//! A small world to test in: a stand-in Gmail that signs with its own key, people with
//! passkeys, and real proofs.
use ark_bls12_381::Fr;
use ark_ff::PrimeField;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use inbux::{Account, Approval, Email, Inbux, InbuxClient, Proof, Setup, Stage, VerifyingKey};
use inbux_prover::{
    circuit::{to_hex, Kind},
    identity, proving,
    witness::prepare,
};
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};
use rsa::{
    pkcs1v15,
    sha2::{Digest, Sha256},
    signature::{SignatureEncoding, Signer},
    traits::PublicKeyParts,
    RsaPrivateKey,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, Vec as SVec,
};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

pub const NOW: u64 = 1_798_200_000;
pub const DELAY: u64 = 7 * 24 * 60 * 60;
pub const WEEK: u64 = DELAY;
pub const USDC: i128 = 10_000_000;
pub const MARIA: &str = "Maria Lopez <maria.lopez@gmail.com>";
pub const JOANNE: &str = "joanne@gmail.com";
pub const THIEF: &str = "thief@gmail.com";

type B = std::vec::Vec<u8>;

pub fn unhex(s: &str) -> B {
    (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap()).collect()
}
pub fn sha(b: &[u8]) -> [u8; 32] {
    Sha256::digest(b).into()
}
fn pepper() -> Fr {
    Fr::from(0xC0FFEEu64)
}
fn keys(kind: Kind) -> &'static proving::Key {
    static KEYS: [OnceLock<proving::Key>; 2] = [OnceLock::new(), OnceLock::new()];
    KEYS[(kind == Kind::Own) as usize].get_or_init(|| proving::generate(kind))
}
pub fn gmail() -> &'static RsaPrivateKey {
    static KEY: OnceLock<RsaPrivateKey> = OnceLock::new();
    KEY.get_or_init(|| RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap())
}
fn address_of(from: &str) -> String {
    identity::normalize(from.rsplit('<').next().unwrap().trim_end_matches('>')).unwrap()
}
fn code_of(address: &str) -> Fr {
    identity::code(&identity::poseidon(), pepper(), address)
}

/// An email, signed and proven. Making one takes seconds, so they are kept.
#[derive(Clone)]
pub struct Sent {
    signature: B,
    tail: B,
    public: std::vec::Vec<B>,
    proof: (B, B, B),
}

pub fn send_at(kind: Kind, from: &str, subject: &str, time: u64) -> Sent {
    send_in(kind, from, subject, time, &format!("<{time}@mail.gmail.com>"), "")
}
/// `references` lists the emails before this one in the conversation.
pub fn send_in(kind: Kind, from: &str, subject: &str, time: u64, id: &str, references: &str) -> Sent {
    static CACHE: OnceLock<Mutex<HashMap<String, Sent>>> = OnceLock::new();
    let mut cache = CACHE.get_or_init(Default::default).lock().unwrap();
    let name = format!("{kind:?}{from}{subject}{time}{id}{references}");
    cache.entry(name).or_insert_with(|| {
        let thread = match references.rsplit(' ').next() {
            Some("") | None => String::new(),
            Some(last) => format!("in-reply-to:{last}\r\nreferences:{references}\r\n"),
        };
        let signed = format!("to:pay@example.com\r\nsubject:{subject}\r\nmessage-id:{id}\r\ndate:Fri, 25 Dec 2026 10:00:00 +0100\r\nfrom:{from}\r\n{thread}mime-version:1.0\r\ndkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=20260707; t={time}; x={}; darn=example.com; h=to:subject:message-id:date:from:in-reply-to:references:mime-version:from:to:cc:subject :date:message-id:reply-to; bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=; b=", time + 604_800).into_bytes();
        let secret = if kind == Kind::Pay { pepper() } else { code_of(&address_of(from)) };
        let prepared = prepare(kind, &signed, secret, &identity::poseidon()).unwrap_or_else(|e| panic!("{e}"));
        let public = prepared.circuit.public.iter().map(|x| unhex(&to_hex(x))).collect();
        let tail = prepared.tail.clone();
        let p = proving::prove(keys(kind), prepared).unwrap();
        let signature = pkcs1v15::SigningKey::<Sha256>::new(gmail().clone()).sign(&signed).to_vec();
        Sent { signature, tail, public, proof: (p.a, p.b, p.c) }
    }).clone()
}
pub fn send(kind: Kind, from: &str, subject: &str) -> Sent {
    send_at(kind, from, subject, NOW)
}

pub fn passkey(owner: &str) -> SigningKey {
    SigningKey::from_slice(&sha(owner.as_bytes())).unwrap()
}
pub fn public_key(key: &SigningKey) -> [u8; 65] {
    key.verifying_key().to_encoded_point(false).as_bytes().try_into().unwrap()
}
pub fn command(name: &str, key: &SigningKey) -> String {
    let code: String = sha(&public_key(key))[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("{name} account {code}")
}

pub struct World {
    pub e: Env,
    pub c: InbuxClient<'static>,
    pub token: TokenClient<'static>,
    pub bank: Address,
}

impl World {
    pub fn new() -> Self {
        Self::with(|e, setup| e.register(Inbux, (setup,)))
    }
    pub fn with(register: impl FnOnce(&Env, Setup) -> Address) -> Self {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().with_mut(|l| {
            l.timestamp = NOW;
            l.min_persistent_entry_ttl = 200 * 17_280;
            l.max_entry_ttl = 400 * 17_280;
        });
        let asset = e.register_stellar_asset_contract_v2(Address::generate(&e));
        let bank = Address::generate(&e);
        StellarAssetClient::new(&e, &asset.address()).mint(&bank, &(1_000_000 * USDC));
        let vk = |kind| {
            let k = proving::verifying_key(&keys(kind).vk);
            let mut ic = SVec::new(&e);
            k.ic.iter().for_each(|p| ic.push_back(n(&e, p)));
            VerifyingKey {
                alpha: n(&e, &k.alpha),
                beta: n(&e, &k.beta),
                gamma: n(&e, &k.gamma),
                delta: n(&e, &k.delta),
                ic,
            }
        };
        let commitment = to_hex(&identity::pepper_commitment(&identity::poseidon(), pepper()));
        let setup = Setup {
            admin: Address::generate(&e),
            token: asset.address(),
            gmail_keys: SVec::from_array(&e, [n(&e, &gmail().n().to_bytes_be())]),
            pepper: n(&e, &unhex(&commitment)),
            site: n(&e, &sha(b"example.com")),
            delay: DELAY,
            pay_key: vk(Kind::Pay),
            own_key: vk(Kind::Own),
        };
        let id = register(&e, setup);
        Self { c: InbuxClient::new(&e, &id), token: TokenClient::new(&e, &asset.address()), e, bank }
    }
    pub fn bytes(&self, b: &[u8]) -> Bytes {
        Bytes::from_slice(&self.e, b)
    }
    pub fn n<const N: usize>(&self, b: &[u8]) -> BytesN<N> {
        n(&self.e, b)
    }
    pub fn id(&self, address: &str) -> BytesN<32> {
        let a = address_of(address);
        self.n(&unhex(&to_hex(&identity::id(&identity::poseidon(), code_of(&a), &a))))
    }
    pub fn email(&self, s: &Sent) -> Email {
        let state = [&s.public[0][16..], &s.public[1][16..]].concat();
        Email {
            key: self.n(&sha(&gmail().n().to_bytes_be())),
            signature: self.n(&s.signature),
            state: self.n(&state),
            blocks: u32::from_be_bytes(s.public[2][28..].try_into().unwrap()),
            tail: self.bytes(&s.tail),
            from: self.n(&s.public[3]),
            proof: Proof { a: self.n(&s.proof.0), b: self.n(&s.proof.1), c: self.n(&s.proof.2) },
        }
    }
    /// The digest Gmail signed, computed the way a browser would.
    pub fn digest(&self, s: &Sent) -> B {
        let signature = rsa::BigUint::from_bytes_be(&s.signature);
        let m = signature.modpow(gmail().e(), gmail().n()).to_bytes_be();
        m[m.len() - 32..].to_vec()
    }
    pub fn approve(&self, key: &SigningKey, name: &str, subject: &[u8]) -> Approval {
        self.approve_with(key, name, subject, Browser::default())
    }
    pub fn approve_with(&self, key: &SigningKey, name: &str, subject: &[u8], b: Browser) -> Approval {
        let expires = b.expires.unwrap_or(self.e.ledger().timestamp() + 300);
        let mut contract = [0u8; 56];
        b.contract.as_ref().unwrap_or(&self.c.address).to_string().copy_into_slice(&mut contract);
        let message = [
            &self.e.ledger().network_id().to_array()[..],
            &contract,
            name.as_bytes(),
            &[0],
            subject,
            &expires.to_be_bytes(),
        ]
        .concat();
        let client = format!("{{\"type\":\"{}\",\"challenge\":\"{}\",\"origin\":\"https://example.com\",\"crossOrigin\":false}}", b.kind, URL_SAFE_NO_PAD.encode(sha(&message)));
        let data = [&sha(b.site.as_bytes())[..], &[b.flags], &[0; 4]].concat();
        let signature: Signature =
            key.sign_prehash(&sha(&[&data[..], &sha(client.as_bytes())].concat())).unwrap();
        let signature = signature.normalize_s().unwrap_or(signature);
        Approval {
            authenticator_data: self.bytes(&data),
            client_data: self.bytes(client.as_bytes()),
            signature: self.n(&signature.to_bytes()),
            expires,
        }
    }
    pub fn open(&self, from: &str) {
        let key = passkey(from);
        let subject = command("open", &key);
        self.c.open(
            &self.email(&send(Kind::Own, from, &subject)),
            &self.bytes(subject.as_bytes()),
            &self.n(&public_key(&key)),
        );
    }
    pub fn open_with(&self, from: &str, dollars: i128) {
        self.open(from);
        self.c.deposit(&self.bank, &self.id(from), &(dollars * USDC));
    }
    pub fn balance(&self, address: &str) -> i128 {
        self.c.account(&self.id(address)).map_or(0, |a: Account| a.balance)
    }
    pub fn pay_parts(&self, from: &str, amount: &str, to: &str) -> (Email, BytesN<32>, Bytes, Approval) {
        let sent = send(Kind::Pay, from, &format!("Send {amount} USDC to {to}"));
        let approval = self.approve(&passkey(from), "pay", &self.digest(&sent));
        (self.email(&sent), self.id(to), self.bytes(amount.as_bytes()), approval)
    }
    pub fn pay(&self, from: &str, amount: &str, to: &str) -> Option<u64> {
        let (email, to, amount, approval) = self.pay_parts(from, amount, to);
        self.c.pay(&email, &to, &amount, &approval)
    }
    /// The parts of a deal between Maria and Joanne, made by the email called `id`.
    pub fn hold_parts(&self, amount: &str, id: &str, time: u64) -> (Email, Bytes, Bytes, Approval) {
        let subject = format!("Hold ${amount} for {JOANNE}: logo");
        let sent = send_in(Kind::Pay, MARIA, &subject, NOW, id, "");
        let approved = [&self.digest(&sent)[..], &time.to_be_bytes()].concat();
        let approval = self.approve(&passkey(MARIA), "hold", &approved);
        (self.email(&sent), self.bytes(format!("${amount}").as_bytes()), self.bytes(id.to_lowercase().as_bytes()), approval)
    }
    pub fn hold(&self, amount: &str, id: &str) -> u64 {
        let (email, amount, thread, approval) = self.hold_parts(amount, id, WEEK);
        self.c.hold(&email, &self.id(JOANNE), &amount, &thread, &WEEK, &approval)
    }
    /// A reply that comes after the emails in `references`.
    pub fn reply(&self, from: &str, references: &str) -> Email {
        let time = self.e.ledger().timestamp();
        self.email(&send_in(Kind::Own, from, &format!("Re: Hold for {JOANNE}: logo"), time, "<reply@mail.gmail.com>", references))
    }
    /// Someone's passkey approves a step of a deal.
    pub fn step(&self, who: &str, name: &str, deal: u64) -> Approval {
        self.approve(&passkey(who), name, &deal.to_be_bytes())
    }
    pub fn stage(&self, deal: u64) -> Stage {
        self.c.deal(&deal).unwrap().stage
    }
    pub fn later(&self, seconds: u64) {
        self.e.ledger().with_mut(|l| l.timestamp += seconds);
    }
}

fn n<const N: usize>(e: &Env, b: &[u8]) -> BytesN<N> {
    BytesN::from_array(e, b.try_into().unwrap())
}
/// Reads an id back as a field element, for tests that need another spelling of it.
pub fn field(b: &[u8]) -> Fr {
    Fr::from_be_bytes_mod_order(b)
}

pub struct Browser {
    pub site: &'static str,
    pub kind: &'static str,
    pub flags: u8,
    pub contract: Option<Address>,
    pub expires: Option<u64>,
}
impl Default for Browser {
    fn default() -> Self {
        Self { site: "example.com", kind: "webauthn.get", flags: 0x05, contract: None, expires: None }
    }
}
