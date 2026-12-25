//! Accounts that belong to Gmail addresses.
//!
//! A payment needs two things, both checked here: an email signed by Gmail, and an
//! approval from the owner's passkey for exactly that email. Nobody else can move
//! money, including whoever runs the server and the admin.
#![no_std]

mod groth16;
mod passkey;
mod rsa;
mod sha256;
mod subject;

pub use groth16::{Proof, VerifyingKey};
pub use passkey::Approval;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, vec, Address,
    Bytes, BytesN, Env, IntoVal, MuxedAddress, String, TryFromVal, Val, Vec,
};

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    UnknownGmailKey = 1,
    BadEmail = 2,
    BadProof = 3,
    EmailExpired = 4,
    EmailUsed = 5,
    BadSubject = 6,
    NoAccount = 7,
    AccountExists = 8,
    WrongPasskey = 9,
    ApprovalExpired = 10,
    WrongApproval = 11,
    NotEnoughMoney = 12,
    BadAmount = 13,
    NoGift = 14,
    GiftAccepted = 15,
    NoRecovery = 16,
    TooEarly = 17,
    BadDestination = 18,
    BadSetup = 19,
}

const HOUR: u64 = 60 * 60;
const DAY: u64 = 24 * HOUR;
const LEDGERS_PER_DAY: u32 = 17_280;
const RENEW_BELOW: u32 = 30 * LEDGERS_PER_DAY;
const RENEW_TO: u32 = 150 * LEDGERS_PER_DAY;

/// A signed email. Its first `blocks` 64-byte blocks are hidden and hash to `state`.
/// `tail` is the rest of the signed header, which holds no names.
#[contracttype]
#[derive(Clone)]
pub struct Email {
    /// SHA-256 of the Gmail key that signed it.
    pub key: BytesN<32>,
    pub signature: BytesN<256>,
    pub state: BytesN<32>,
    pub blocks: u32,
    pub tail: Bytes,
    /// The sender's account.
    pub from: BytesN<32>,
    pub proof: Proof,
}

#[contracttype]
#[derive(Clone)]
pub struct Setup {
    /// May propose Gmail keys, which start working after `delay`, and remove them.
    pub admin: Address,
    pub token: Address,
    pub gmail_keys: Vec<BytesN<256>>,
    /// Commitment to the secret that turns addresses into account ids.
    pub pepper: BytesN<32>,
    /// SHA-256 of the website's domain. Passkeys of other sites are refused.
    pub site: BytesN<32>,
    /// Seconds before a new Gmail key or a recovered account starts working.
    pub delay: u64,
    pub pay_key: VerifyingKey,
    pub own_key: VerifyingKey,
}

#[contracttype]
#[derive(Clone)]
pub struct Account {
    pub passkey: BytesN<65>,
    pub balance: i128,
}
/// A new passkey waiting to replace a lost one.
#[contracttype]
#[derive(Clone)]
pub struct Recovery {
    pub passkey: BytesN<65>,
    pub ready_at: u64,
}
/// Money for someone who has not opened an account yet.
#[contracttype]
#[derive(Clone)]
pub struct Gift {
    pub from: BytesN<32>,
    pub to: BytesN<32>,
    pub amount: i128,
}
#[contracttype]
#[derive(Clone)]
pub struct GmailKey {
    pub modulus: BytesN<256>,
    pub active_at: u64,
}

#[contracttype]
enum Key {
    Setup,
    Gifts,
    Gmail(BytesN<32>),
    Account(BytesN<32>),
    Recovery(BytesN<32>),
    Used(BytesN<32>),
    Gift(u64),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub account: BytesN<32>,
}
#[contractevent]
pub struct Deposited {
    #[topic]
    pub account: BytesN<32>,
    pub amount: i128,
}
#[contractevent]
pub struct Paid {
    #[topic]
    pub from: BytesN<32>,
    #[topic]
    pub to: BytesN<32>,
    pub amount: i128,
    /// Set when the recipient has no account yet.
    pub gift: Option<u64>,
}
#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub account: BytesN<32>,
    pub amount: i128,
}
#[contractevent]
pub struct GiftClosed {
    #[topic]
    pub gift: u64,
    /// Who got the money: the recipient, or the sender who took it back.
    pub account: BytesN<32>,
}
#[contractevent]
pub struct RecoveryChanged {
    #[topic]
    pub account: BytesN<32>,
    /// When the new passkey can take over; zero once it is finished or cancelled.
    pub ready_at: u64,
}
#[contractevent]
pub struct GmailKeyChanged {
    #[topic]
    pub key: BytesN<32>,
    /// When it starts working; zero if removed.
    pub active_at: u64,
}

#[contract]
pub struct Inbux;

#[contractimpl]
impl Inbux {
    pub fn __constructor(e: Env, setup: Setup) -> Result<(), Error> {
        if TokenClient::new(&e, &setup.token).decimals() != subject::DECIMALS {
            return Err(Error::BadSetup);
        }
        for modulus in setup.gmail_keys.iter() {
            add_gmail_key(&e, modulus, 0)?;
        }
        e.storage().instance().set(&Key::Setup, &setup);
        Ok(())
    }

    /// Opens the sender's account. The subject is "open account <code>", where the code
    /// is the start of the passkey's hash, so nobody can attach a different passkey.
    pub fn open(e: Env, email: Email, subject: Bytes, passkey: BytesN<65>) -> Result<(), Error> {
        read_own(&e, &email, &subject, DAY)?;
        names_passkey(&e, &subject, b"open account ", &passkey)?;
        let id = email.from;
        if e.storage().persistent().has(&Key::Account(id.clone())) {
            return Err(Error::AccountExists);
        }
        save_account(&e, &id, &Account { passkey, balance: 0 });
        Opened { account: id }.publish(&e);
        Ok(())
    }

    /// Adds money to an open account. Anyone can.
    pub fn deposit(e: Env, from: Address, account: BytesN<32>, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        credit(&e, &account, amount)?;
        TokenClient::new(&e, &setup(&e).token).transfer(&from, &e.current_contract_address(), &amount);
        Deposited { account, amount }.publish(&e);
        Ok(())
    }

    /// Pays another Gmail address, as the email says. If its owner has no account yet
    /// the money waits as a gift, whose number is returned.
    pub fn pay(
        e: Env,
        email: Email,
        to: BytesN<32>,
        amount: Bytes,
        approval: Approval,
    ) -> Result<Option<u64>, Error> {
        let setup = setup(&e);
        let text = one_field(&e, &amount, 12)?;
        let digest = read(&e, &email, &setup.pay_key, vec![&e, setup.pepper, to.clone(), text], HOUR)?;
        let amount = with_bytes(&amount, subject::amount).ok_or(Error::BadAmount)?;
        spend(&e, &email.from, amount, &action(&e, b"pay", &digest.to_array()), &approval)?;

        let gift = if e.storage().persistent().has(&Key::Account(to.clone())) {
            credit(&e, &to, amount)?;
            None
        } else {
            let number = e.storage().instance().get(&Key::Gifts).unwrap_or(0u64) + 1;
            e.storage().instance().set(&Key::Gifts, &number);
            let gift = Gift { from: email.from.clone(), to: to.clone(), amount };
            save(&e, &Key::Gift(number), &gift);
            Some(number)
        };
        Paid { from: email.from, to, amount, gift }.publish(&e);
        Ok(gift)
    }

    /// Sends money out to the Stellar address named in the subject.
    pub fn withdraw(e: Env, email: Email, subject: Bytes, approval: Approval) -> Result<(), Error> {
        let digest = read_own(&e, &email, &subject, HOUR)?;
        let (amount, address, length) = with_bytes(&subject, subject::withdrawal).ok_or(Error::BadSubject)?;
        let to = MuxedAddress::from_string(&String::from_bytes(&e, &address[..length]));
        if to.address() == e.current_contract_address() {
            return Err(Error::BadDestination);
        }
        spend(&e, &email.from, amount, &action(&e, b"withdraw", &digest.to_array()), &approval)?;
        TokenClient::new(&e, &setup(&e).token).transfer(&e.current_contract_address(), &to, &amount);
        Withdrawn { account: email.from, amount }.publish(&e);
        Ok(())
    }

    /// Moves a gift into the recipient's account once they have opened it. Anyone can
    /// send this; the money can only go to the recipient.
    pub fn collect(e: Env, gift: u64) -> Result<(), Error> {
        let Gift { to, amount, .. } = close_gift(&e, gift)?;
        credit(&e, &to, amount)?;
        GiftClosed { gift, account: to }.publish(&e);
        Ok(())
    }

    /// Returns a gift to its sender, as long as the recipient has not opened an account.
    pub fn take_back(e: Env, gift: u64, approval: Approval) -> Result<(), Error> {
        let Gift { from, to, amount } = close_gift(&e, gift)?;
        if e.storage().persistent().has(&Key::Account(to)) {
            return Err(Error::GiftAccepted);
        }
        let mut account = account(&e, &from)?;
        let action = action(&e, b"take back", &gift.to_be_bytes());
        passkey::check(&e, &account.passkey, &setup(&e).site, &action, &approval)?;
        account.balance += amount;
        save_account(&e, &from, &account);
        GiftClosed { gift, account: from }.publish(&e);
        Ok(())
    }

    /// For a lost passkey. The subject is "recover account <code>". The new passkey
    /// takes over after the delay unless the old one cancels.
    pub fn recover(e: Env, email: Email, subject: Bytes, passkey: BytesN<65>) -> Result<(), Error> {
        read_own(&e, &email, &subject, DAY)?;
        names_passkey(&e, &subject, b"recover account ", &passkey)?;
        account(&e, &email.from)?;
        let ready_at = e.ledger().timestamp() + setup(&e).delay;
        save(&e, &Key::Recovery(email.from.clone()), &Recovery { passkey, ready_at });
        RecoveryChanged { account: email.from, ready_at }.publish(&e);
        Ok(())
    }

    pub fn finish_recovery(e: Env, id: BytesN<32>) -> Result<(), Error> {
        let recovery = close_recovery(&e, &id)?;
        if e.ledger().timestamp() < recovery.ready_at {
            return Err(Error::TooEarly);
        }
        let mut account = account(&e, &id)?;
        account.passkey = recovery.passkey;
        save_account(&e, &id, &account);
        RecoveryChanged { account: id, ready_at: 0 }.publish(&e);
        Ok(())
    }

    pub fn cancel_recovery(e: Env, id: BytesN<32>, approval: Approval) -> Result<(), Error> {
        let recovery = close_recovery(&e, &id)?;
        let action = action(&e, b"cancel recovery", &recovery.passkey.to_array());
        passkey::check(&e, &account(&e, &id)?.passkey, &setup(&e).site, &action, &approval)?;
        RecoveryChanged { account: id, ready_at: 0 }.publish(&e);
        Ok(())
    }

    /// Announces a new Gmail signing key. It starts working after the delay, so
    /// everyone can compare it with the one Gmail publishes, and leave if it is wrong.
    pub fn propose_gmail_key(e: Env, modulus: BytesN<256>) -> Result<(), Error> {
        let setup = setup(&e);
        setup.admin.require_auth();
        add_gmail_key(&e, modulus, e.ledger().timestamp() + setup.delay)
    }

    /// Stops a key at once, for when Gmail retires it or it leaks.
    pub fn remove_gmail_key(e: Env, key: BytesN<32>) {
        setup(&e).admin.require_auth();
        e.storage().persistent().remove(&Key::Gmail(key.clone()));
        GmailKeyChanged { key, active_at: 0 }.publish(&e);
    }

    pub fn account(e: Env, id: BytesN<32>) -> Option<Account> {
        e.storage().persistent().get(&Key::Account(id))
    }
    pub fn recovery(e: Env, id: BytesN<32>) -> Option<Recovery> {
        e.storage().persistent().get(&Key::Recovery(id))
    }
    pub fn gift(e: Env, number: u64) -> Option<Gift> {
        e.storage().persistent().get(&Key::Gift(number))
    }
    pub fn gmail_key(e: Env, key: BytesN<32>) -> Option<GmailKey> {
        e.storage().persistent().get(&Key::Gmail(key))
    }
    pub fn setup(e: Env) -> Setup {
        setup(&e)
    }
}

/// Renewing this entry also renews the contract's code, which costs far more than a
/// payment. No user should pay that, so the operator renews both from outside.
fn setup(e: &Env) -> Setup {
    e.storage().instance().get(&Key::Setup).expect("set by the constructor")
}

fn save<T: IntoVal<Env, Val>>(e: &Env, key: &Key, value: &T) {
    e.storage().persistent().set(key, value);
    e.storage().persistent().extend_ttl(key, RENEW_BELOW, RENEW_TO);
}

fn account(e: &Env, id: &BytesN<32>) -> Result<Account, Error> {
    e.storage().persistent().get(&Key::Account(id.clone())).ok_or(Error::NoAccount)
}
fn save_account(e: &Env, id: &BytesN<32>, account: &Account) {
    save(e, &Key::Account(id.clone()), account);
}

fn credit(e: &Env, id: &BytesN<32>, amount: i128) -> Result<(), Error> {
    let mut account = account(e, id)?;
    account.balance += amount;
    save_account(e, id, &account);
    Ok(())
}

/// The only way money leaves an account: its passkey must approve `action`.
fn spend(e: &Env, id: &BytesN<32>, amount: i128, action: &Bytes, approval: &Approval) -> Result<(), Error> {
    let mut account = account(e, id)?;
    passkey::check(e, &account.passkey, &setup(e).site, action, approval)?;
    if account.balance < amount {
        return Err(Error::NotEnoughMoney);
    }
    account.balance -= amount;
    save_account(e, id, &account);
    Ok(())
}

/// An email's digest covers its recipient and amount, so approving the digest approves both.
fn action(e: &Env, name: &[u8], subject: &[u8]) -> Bytes {
    let mut b = Bytes::from_slice(e, name);
    b.push_back(0);
    b.extend_from_slice(subject);
    b
}

/// Reads an entry and removes it, so it can be used once.
fn take<T: TryFromVal<Env, Val>>(e: &Env, key: &Key) -> Option<T> {
    let value = e.storage().persistent().get(key);
    e.storage().persistent().remove(key);
    value
}
fn close_gift(e: &Env, number: u64) -> Result<Gift, Error> {
    take(e, &Key::Gift(number)).ok_or(Error::NoGift)
}
fn close_recovery(e: &Env, id: &BytesN<32>) -> Result<Recovery, Error> {
    take(e, &Key::Recovery(id.clone())).ok_or(Error::NoRecovery)
}

fn add_gmail_key(e: &Env, modulus: BytesN<256>, active_at: u64) -> Result<(), Error> {
    if !rsa::is_modulus(&modulus.to_array()) {
        return Err(Error::BadSetup);
    }
    let key = e.crypto().sha256(&modulus.clone().into()).to_bytes();
    if e.storage().persistent().has(&Key::Gmail(key.clone())) {
        return Err(Error::BadSetup);
    }
    save(e, &Key::Gmail(key.clone()), &GmailKey { modulus, active_at });
    GmailKeyChanged { key, active_at }.publish(e);
    Ok(())
}

/// Runs `f` on a copy of up to 1,024 bytes.
fn with_bytes<T>(bytes: &Bytes, f: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
    let mut buffer = [0u8; sha256::MAX_REST];
    let buffer = buffer.get_mut(..bytes.len() as usize)?;
    bytes.copy_into_slice(buffer);
    f(buffer)
}

/// Text as the proof packs it: up to 31 bytes in one number, first byte lowest.
fn one_field(e: &Env, text: &Bytes, longest: u32) -> Result<BytesN<32>, Error> {
    if text.len() > longest {
        return Err(Error::BadSubject);
    }
    let mut out = [0; 32];
    for (i, c) in text.iter().enumerate() {
        out[31 - i] = c;
    }
    Ok(BytesN::from_array(e, &out))
}

/// Checks an email whose whole subject is public.
fn read_own(e: &Env, email: &Email, subject: &Bytes, valid_for: u64) -> Result<BytesN<32>, Error> {
    if subject.len() > 4 * 31 {
        return Err(Error::BadSubject);
    }
    let mut public = vec![e];
    for i in 0..4 {
        let part = subject.slice((31 * i).min(subject.len())..(31 * (i + 1)).min(subject.len()));
        public.push_back(one_field(e, &part, 31)?);
    }
    read(e, email, &setup(e).own_key, public, valid_for)
}

/// Checks Gmail's signature and the proof about the hidden part, then spends the email.
/// Returns the digest Gmail signed.
fn read(
    e: &Env,
    email: &Email,
    key: &VerifyingKey,
    mut public: Vec<BytesN<32>>,
    valid_for: u64,
) -> Result<BytesN<32>, Error> {
    let now = e.ledger().timestamp();
    let gmail: GmailKey =
        e.storage().persistent().get(&Key::Gmail(email.key.clone())).ok_or(Error::UnknownGmailKey)?;
    if now < gmail.active_at {
        return Err(Error::TooEarly);
    }
    let state = email.state.to_array();
    let (digest, signed_at) = with_bytes(&email.tail, |tail| {
        Some((sha256::finish(&state, email.blocks, tail)?, subject::signed_at(tail)?))
    })
    .ok_or(Error::BadEmail)?;
    if !rsa::verify(&gmail.modulus.to_array(), &email.signature.to_array(), &digest) {
        return Err(Error::BadEmail);
    }
    if signed_at > now + 5 * 60 || signed_at.saturating_add(valid_for) < now {
        return Err(Error::EmailExpired);
    }

    let half = |from: usize| {
        let mut b = [0; 32];
        b[16..].copy_from_slice(&state[from..from + 16]);
        BytesN::from_array(e, &b)
    };
    let mut blocks = [0; 32];
    blocks[28..].copy_from_slice(&email.blocks.to_be_bytes());
    public.push_front(email.from.clone());
    public.push_front(BytesN::from_array(e, &blocks));
    public.push_front(half(16));
    public.push_front(half(0));
    if !public.iter().all(|x| groth16::is_canonical(&x)) || !groth16::verify(e, key, &email.proof, &public) {
        return Err(Error::BadProof);
    }

    let digest = BytesN::from_array(e, &digest);
    let used = Key::Used(digest.clone());
    if e.storage().persistent().has(&used) {
        return Err(Error::EmailUsed);
    }
    save(e, &used, &());
    Ok(digest)
}

/// The subject must be `command` and the first 16 bytes of the passkey's hash in hex.
fn names_passkey(e: &Env, subject: &Bytes, command: &[u8], passkey: &BytesN<65>) -> Result<(), Error> {
    let mut expected = Bytes::from_slice(e, command);
    let hash = e.crypto().sha256(&passkey.clone().into()).to_array();
    for b in &hash[..16] {
        for digit in [b >> 4, b & 15] {
            expected.push_back(if digit < 10 { b'0' + digit } else { b'a' + digit - 10 });
        }
    }
    (*subject == expected).then_some(()).ok_or(Error::WrongPasskey)
}
