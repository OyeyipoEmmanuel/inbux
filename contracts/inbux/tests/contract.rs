mod world;
use inbux::{Error, Stage};
use inbux_prover::circuit::Kind;
use soroban_sdk::{testutils::{Address as _, Ledger}, Address, BytesN};
use world::*;

/// The call must fail with this error, or with any error the network itself raises.
macro_rules! refused {
    ($call:expr, $error:ident) => {
        match $call {
            Err(Ok(e)) => assert_eq!(e, Error::$error),
            Err(Err(e)) => panic!("expected {:?}, got {e:?}", Error::$error),
            Ok(_) => panic!("accepted, expected {:?}", Error::$error),
        }
    };
    ($call:expr) => {
        assert!(matches!($call, Err(Err(_))), "expected the network to refuse")
    };
}

#[test]
fn maria_pays_joanne_who_never_signed_up() {
    let w = World::new();
    w.open_with(MARIA, 50);

    let gift = w.pay(MARIA, "20", JOANNE).expect("Joanne has no account yet");
    assert_eq!(w.balance(MARIA), 30 * USDC);
    assert_eq!(w.c.gift(&gift).unwrap().amount, 20 * USDC);

    refused!(w.c.try_collect(&gift), NoAccount);
    w.open(JOANNE);
    w.c.collect(&gift);
    assert_eq!(w.balance(JOANNE), 20 * USDC);
    refused!(w.c.try_collect(&gift), NoGift);

    // Now she has an account, so paying her needs no gift. Any spelling reaches her.
    assert_eq!(w.pay(MARIA, "1.50", "Jo.Anne+shop@gmail.com"), None);
    assert_eq!(w.balance(JOANNE), 215 * USDC / 10);

    let wallet = Address::generate(&w.e);
    let subject = format!("send 5 usdc to {}", wallet.to_string()).to_lowercase();
    let sent = send(Kind::Own, JOANNE, &subject);
    let approval = w.approve(&passkey(JOANNE), "withdraw", &w.digest(&sent));
    w.c.withdraw(&w.email(&sent), &w.bytes(subject.as_bytes()), &approval);
    assert_eq!(w.token.balance(&wallet), 5 * USDC);

    // Every dollar is accounted for.
    assert_eq!(w.balance(MARIA) + w.balance(JOANNE), w.token.balance(&w.c.address));
}

#[test]
fn nobody_can_change_a_payment() {
    let w = World::new();
    w.open_with(MARIA, 5_000);
    w.open(THIEF);
    let (email, to, amount, approval) = w.pay_parts(MARIA, "20", JOANNE);

    refused!(w.c.try_pay(&email, &to, &w.bytes(b"2000"), &approval), BadProof);
    refused!(w.c.try_pay(&email, &w.id(THIEF), &amount, &approval), BadProof);
    let mut bad = email.clone();
    bad.from = w.id(THIEF);
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), BadProof);
    let mut bad = email.clone();
    bad.tail.set(3, b'z');
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), BadEmail);
    let mut bad = email.clone();
    bad.signature.set(100, bad.signature.get(100).unwrap() ^ 1);
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), BadEmail);
    let mut bad = email.clone();
    bad.state.set(0, bad.state.get(0).unwrap() ^ 1);
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), BadEmail);
    let mut bad = email.clone();
    bad.key = BytesN::from_array(&w.e, &[9; 32]);
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), UnknownGmailKey);
    // The proof of another email, for the same people.
    let mut bad = email.clone();
    bad.proof = w.pay_parts(MARIA, "1", JOANNE).0.proof;
    refused!(w.c.try_pay(&bad, &to, &amount, &approval), BadProof);

    assert_eq!(w.balance(MARIA), 5_000 * USDC);
    w.c.pay(&email, &to, &amount, &approval);
    assert_eq!(w.balance(MARIA), 4_980 * USDC);
}

#[test]
fn gmail_alone_is_not_enough() {
    let w = World::new();
    w.open_with(MARIA, 100);
    // The thief is inside Maria's Gmail and really sent this from it.
    let sent = send(Kind::Pay, MARIA, "Send 50 USDC to thief@gmail.com");
    let (email, to, amount) = (w.email(&sent), w.id(THIEF), w.bytes(b"50"));
    let digest = w.digest(&sent);
    let key = passkey(MARIA);

    refused!(w.c.try_pay(&email, &to, &amount, &w.approve(&passkey(THIEF), "pay", &digest)));
    // Approvals Maria gave for something else, or somewhere else.
    let other = w.pay_parts(MARIA, "1", JOANNE).3;
    refused!(w.c.try_pay(&email, &to, &amount, &other), WrongApproval);
    refused!(w.c.try_pay(&email, &to, &amount, &w.approve(&key, "withdraw", &digest)), WrongApproval);
    for browser in [
        Browser { site: "examp1e.com", ..Default::default() },
        Browser { flags: 0x01, ..Default::default() }, // touched, but no fingerprint, face or PIN
        Browser { kind: "webauthn.create", ..Default::default() },
        Browser { contract: Some(Address::generate(&w.e)), ..Default::default() },
    ] {
        refused!(
            w.c.try_pay(&email, &to, &amount, &w.approve_with(&key, "pay", &digest, browser)),
            WrongApproval
        );
    }
    for expires in [NOW - 1, NOW + 3_601] {
        let approval =
            w.approve_with(&key, "pay", &digest, Browser { expires: Some(expires), ..Default::default() });
        refused!(w.c.try_pay(&email, &to, &amount, &approval), ApprovalExpired);
    }
    // Moving the expiry changes what was signed.
    let mut approval = w.approve(&key, "pay", &digest);
    approval.expires += 60;
    refused!(w.c.try_pay(&email, &to, &amount, &approval), WrongApproval);
    assert_eq!(w.balance(MARIA), 100 * USDC);
}

#[test]
fn an_email_works_once_and_for_an_hour() {
    let w = World::new();
    w.open_with(MARIA, 100);
    let (email, to, amount, approval) = w.pay_parts(MARIA, "20", JOANNE);
    w.c.pay(&email, &to, &amount, &approval);
    refused!(w.c.try_pay(&email, &to, &amount, &approval), EmailUsed);

    let (email, to, amount, _) = w.pay_parts(MARIA, "1", JOANNE);
    let digest = w.digest(&send(Kind::Pay, MARIA, "Send 1 USDC to joanne@gmail.com"));
    w.later(3_601);
    let approval = w.approve(&passkey(MARIA), "pay", &digest);
    refused!(w.c.try_pay(&email, &to, &amount, &approval), EmailExpired);
    assert_eq!(w.balance(MARIA), 80 * USDC);
}

#[test]
fn only_what_is_there_can_be_spent() {
    let w = World::new();
    w.open_with(MARIA, 10);
    let (email, to, amount, approval) = w.pay_parts(MARIA, "20", JOANNE);
    refused!(w.c.try_pay(&email, &to, &amount, &approval), NotEnoughMoney);
    let (email, to, amount, approval) = w.pay_parts(MARIA, "0", JOANNE);
    refused!(w.c.try_pay(&email, &to, &amount, &approval), BadAmount);
    refused!(w.c.try_deposit(&w.bank, &w.id(MARIA), &-5), BadAmount);
    refused!(w.c.try_deposit(&w.bank, &w.id(JOANNE), &5), NoAccount);
    // Paying yourself changes nothing.
    w.pay(MARIA, "10", MARIA.rsplit('<').next().unwrap().trim_end_matches('>'));
    assert_eq!(w.balance(MARIA), 10 * USDC);
}

#[test]
fn an_account_opens_only_with_the_passkey_its_owner_named() {
    let w = World::new();
    let (mine, theirs) = (passkey(MARIA), passkey(THIEF));
    let subject = command("open", &mine);
    let email = w.email(&send(Kind::Own, MARIA, &subject));
    let subject = w.bytes(subject.as_bytes());

    refused!(w.c.try_open(&email, &subject, &w.n(&public_key(&theirs))), WrongPasskey);
    refused!(
        w.c.try_open(&email, &w.bytes(command("open", &theirs).as_bytes()), &w.n(&public_key(&theirs))),
        BadProof
    );

    // The same id written as id + field order must not count as another account.
    let mut twin = email.clone();
    let order = ark_ff::BigInteger::to_bytes_be(&<ark_bls12_381::Fr as ark_ff::PrimeField>::MODULUS);
    let id = rsa::BigUint::from_bytes_be(&email.from.to_array()) + rsa::BigUint::from_bytes_be(&order);
    let id: [u8; 32] = id.to_bytes_be().try_into().unwrap();
    assert_eq!(field(&id), field(&email.from.to_array()));
    twin.from = w.n(&id);
    refused!(w.c.try_open(&twin, &subject, &w.n(&public_key(&mine))), BadProof);

    w.c.open(&email, &subject, &w.n(&public_key(&mine)));
    let again = command("open", &theirs);
    let email = w.email(&send(Kind::Own, MARIA, &again));
    refused!(w.c.try_open(&email, &w.bytes(again.as_bytes()), &w.n(&public_key(&theirs))), AccountExists);
}

#[test]
fn a_gift_can_be_taken_back_until_it_is_accepted() {
    let w = World::new();
    w.open_with(MARIA, 50);
    let first = w.pay(MARIA, "20", JOANNE).unwrap();
    let second = w.pay(MARIA, "1", JOANNE).unwrap();
    let back = |gift: u64, owner| w.approve(&passkey(owner), "take back", &gift.to_be_bytes());

    refused!(w.c.try_take_back(&first, &back(first, THIEF)));
    refused!(w.c.try_take_back(&first, &back(second, MARIA)), WrongApproval);
    w.c.take_back(&first, &back(first, MARIA));
    assert_eq!(w.balance(MARIA), 49 * USDC);
    refused!(w.c.try_take_back(&first, &back(first, MARIA)), NoGift);

    w.open(JOANNE);
    refused!(w.c.try_take_back(&second, &back(second, MARIA)), GiftAccepted);
    w.c.collect(&second);
    assert_eq!(w.balance(JOANNE), USDC);
}

#[test]
fn a_lost_passkey_can_be_replaced_after_a_wait() {
    let w = World::new();
    w.open_with(MARIA, 50);
    let (id, new) = (w.id(MARIA), passkey("Maria's new phone"));
    let subject = command("recover", &new);
    let recover = |time| {
        let email = w.email(&send_at(Kind::Own, MARIA, &subject, time));
        w.c.try_recover(&email, &w.bytes(subject.as_bytes()), &w.n(&public_key(&new)))
    };
    refused!(w.c.try_finish_recovery(&id), NoRecovery);
    assert!(recover(NOW).is_ok());
    refused!(w.c.try_finish_recovery(&id), TooEarly);

    // The old passkey still works, and can stop a recovery its owner did not ask for.
    let action = public_key(&new);
    refused!(w.c.try_cancel_recovery(&id, &w.approve(&new, "cancel recovery", &action)));
    w.c.cancel_recovery(&id, &w.approve(&passkey(MARIA), "cancel recovery", &action));
    w.later(DELAY);
    refused!(w.c.try_finish_recovery(&id), NoRecovery);

    assert!(recover(NOW + DELAY).is_ok());
    w.later(DELAY);
    w.c.finish_recovery(&id);
    let account = w.c.account(&id).unwrap();
    assert_eq!((account.passkey, account.balance), (w.n(&public_key(&new)), 50 * USDC));
}

#[test]
fn a_new_gmail_key_has_to_wait() {
    let w = World::new();
    let old = w.email(&send(Kind::Own, MARIA, &command("open", &passkey(MARIA)))).key;
    let modulus = w.c.gmail_key(&old).unwrap().modulus;
    w.c.remove_gmail_key(&old);
    let open = |time| {
        let subject = command("open", &passkey(MARIA));
        let email = w.email(&send_at(Kind::Own, MARIA, &subject, time));
        w.c.try_open(&email, &w.bytes(subject.as_bytes()), &w.n(&public_key(&passkey(MARIA))))
    };
    refused!(open(NOW), UnknownGmailKey);
    w.c.propose_gmail_key(&modulus);
    refused!(open(NOW), TooEarly);
    w.later(DELAY);
    assert!(open(NOW + DELAY).is_ok());
    refused!(w.c.try_propose_gmail_key(&w.n(&[0; 256])), BadSetup);
}

#[test]
fn only_the_admin_changes_gmail_keys() {
    let w = World::new();
    let key = w.email(&send(Kind::Own, MARIA, &command("open", &passkey(MARIA)))).key;
    w.e.set_auths(&[]);
    assert!(w.c.try_remove_gmail_key(&key).is_err());
    assert!(w.c.try_propose_gmail_key(&w.n(&[0xff; 256])).is_err());
    assert!(w.c.try_deposit(&w.bank, &w.id(MARIA), &1).is_err());
}

#[test]
fn withdrawals_go_only_where_the_email_says() {
    let w = World::new();
    w.open_with(MARIA, 50);
    let withdraw = |subject: &str| {
        let subject = subject.to_lowercase();
        let sent = send(Kind::Own, MARIA, &subject);
        let approval = w.approve(&passkey(MARIA), "withdraw", &w.digest(&sent));
        w.c.try_withdraw(&w.email(&sent), &w.bytes(subject.as_bytes()), &approval)
    };
    let itself = w.c.address.to_string();
    refused!(withdraw(&format!("send 5 usdc to {itself}")), BadDestination);
    refused!(withdraw("send 5 usdc to my friend"), BadSubject);
    // One wrong character breaks the address's checksum.
    refused!(withdraw("send 5 usdc to gbbd47if6lwk7p7mdevscwr7dpuwv3ny3dtqevfl4nat4aqh3zllfla6"));
    // An "open account" email cannot double as a payment, nor one kind of proof as the other.
    refused!(withdraw(&command("open", &passkey(THIEF))), BadSubject);
    let pay = w.pay_parts(MARIA, "5", JOANNE);
    refused!(w.c.try_withdraw(&pay.0, &w.bytes(b"send 5 usdc to joanne@gmail.com"), &pay.3), BadProof);
    assert_eq!(w.balance(MARIA), 50 * USDC);
}

const DEAL: &str = "<CAF+deal-1@mail.gmail.com>";
const OTHER: &str = "<CAF+deal-2@mail.gmail.com>";
const OURS: &str = "<notice-from-inbux@gmail.com>";

#[test]
fn joanne_is_paid_for_work_she_delivered_by_reply() {
    let w = World::new();
    w.open_with(MARIA, 200);
    let deal = w.hold("150", DEAL);
    assert_eq!((w.balance(MARIA), w.balance(JOANNE), w.stage(deal)), (50 * USDC, 0, Stage::Working));

    // Her reply needs an account to pay to. It may answer our notice about Maria's email.
    let reply = w.reply(JOANNE, &format!("{DEAL} {OURS}"));
    refused!(w.c.try_deliver(&reply, &deal), NoAccount);
    w.open(JOANNE);
    w.c.deliver(&reply, &deal);
    assert_eq!(w.stage(deal), Stage::Delivered);

    refused!(w.c.try_release(&deal, &w.step(JOANNE, "release", deal)));
    refused!(w.c.try_release(&deal, &w.step(MARIA, "object", deal)), WrongApproval);
    refused!(w.c.try_release(&deal, &w.step(MARIA, "release", deal + 1)), WrongApproval);
    w.c.release(&deal, &w.step(MARIA, "release", deal));
    assert_eq!((w.balance(MARIA), w.balance(JOANNE), w.stage(deal)), (50 * USDC, 150 * USDC, Stage::Paid));

    // It is over: nothing pays twice.
    refused!(w.c.try_release(&deal, &w.step(MARIA, "release", deal)), WrongStage);
    refused!(w.c.try_refund(&deal, &w.step(JOANNE, "refund", deal)), WrongStage);
    refused!(w.c.try_deliver(&w.reply(JOANNE, DEAL), &deal), WrongStage);
    w.later(10 * DELAY);
    refused!(w.c.try_settle(&deal), WrongStage);
    refused!(w.c.try_settle(&99), NoDeal);
    assert_eq!(w.token.balance(&w.c.address), 200 * USDC);
}

#[test]
fn only_her_reply_to_that_very_email_delivers() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(JOANNE);
    w.open(THIEF);
    let (first, second) = (w.hold("100", DEAL), w.hold("50", OTHER));

    // Real emails, really signed: from someone else, in another conversation, in none.
    refused!(w.c.try_deliver(&w.reply(THIEF, DEAL), &first), WrongSender);
    refused!(w.c.try_deliver(&w.reply(MARIA, DEAL), &first), WrongSender);
    refused!(w.c.try_deliver(&w.reply(JOANNE, OTHER), &first), WrongThread);
    refused!(w.c.try_deliver(&w.reply(JOANNE, ""), &first), WrongThread);
    refused!(w.c.try_deliver(&w.reply(JOANNE, &format!("x{DEAL}")), &first), WrongThread);
    // Emails changed on the way.
    let mut bad = w.reply(THIEF, DEAL);
    bad.from = w.id(JOANNE);
    refused!(w.c.try_deliver(&bad, &first), BadProof);
    let other = w.reply(JOANNE, OTHER);
    let mut bad = other.clone();
    bad.tail = w.reply(JOANNE, DEAL).tail;
    refused!(w.c.try_deliver(&bad, &first), BadEmail);

    // One reply counts once, for one deal.
    w.c.deliver(&other, &second);
    assert_eq!((w.stage(first), w.stage(second)), (Stage::Working, Stage::Delivered));
    refused!(w.c.try_deliver(&other, &second), WrongStage);
}

#[test]
fn nobody_can_change_a_deal() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(THIEF);
    let to = w.id(JOANNE);
    let (email, amount, thread, approval) = w.hold_parts("100", DEAL, WEEK);
    let other = w.bytes(OTHER.to_lowercase().as_bytes());

    refused!(w.c.try_hold(&email, &w.id(THIEF), &amount, &thread, &WEEK, &approval), BadProof);
    refused!(w.c.try_hold(&email, &to, &w.bytes(b"$1"), &thread, &WEEK, &approval), BadProof);
    refused!(w.c.try_hold(&email, &to, &amount, &other, &WEEK, &approval), BadProof);
    refused!(w.c.try_hold(&email, &to, &amount, &w.bytes(b"<"), &WEEK, &approval), WrongThread);
    refused!(w.c.try_hold(&email, &to, &amount, &w.bytes(&[b'x'; 94]), &WEEK, &approval), BadSubject);
    // The deadline is part of what the passkey approved.
    refused!(w.c.try_hold(&email, &to, &amount, &thread, &(2 * WEEK), &approval), WrongApproval);
    for time in [0, 90 * 24 * 60 * 60 + 1, u64::MAX] {
        refused!(w.c.try_hold(&email, &to, &amount, &thread, &time, &approval), BadDeadline);
    }
    // A deal is not a payment, and a payment is not a deal.
    let pays = w.approve(&passkey(MARIA), "pay", &w.digest(&send_in(Kind::Pay, MARIA, "Hold $100 for joanne@gmail.com: logo", NOW, DEAL, "")));
    refused!(w.c.try_pay(&email, &to, &amount, &pays), BadProof);
    let pay = w.pay_parts(MARIA, "20", JOANNE);
    let its = w.bytes(format!("<{NOW}@mail.gmail.com>").as_bytes());
    refused!(w.c.try_hold(&pay.0, &to, &pay.2, &its, &WEEK, &pay.3), BadProof);

    w.c.hold(&email, &to, &amount, &thread, &WEEK, &approval);
    refused!(w.c.try_hold(&email, &to, &amount, &thread, &WEEK, &approval), EmailUsed);
    let (email, amount, thread, approval) = w.hold_parts("101", OTHER, WEEK);
    refused!(w.c.try_hold(&email, &to, &amount, &thread, &WEEK, &approval), NotEnoughMoney);
    assert_eq!(w.balance(MARIA), 100 * USDC);
}

#[test]
fn a_missed_deadline_returns_the_money() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(JOANNE);
    let deal = w.hold("150", DEAL);
    w.later(WEEK);
    refused!(w.c.try_settle(&deal), TooEarly);
    w.later(1);
    refused!(w.c.try_deliver(&w.reply(JOANNE, DEAL), &deal), WrongStage);
    w.c.settle(&deal);
    assert_eq!((w.balance(MARIA), w.balance(JOANNE), w.stage(deal)), (200 * USDC, 0, Stage::Returned));
    refused!(w.c.try_settle(&deal), WrongStage);
}

#[test]
fn only_the_payer_gives_more_time_and_never_less() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(JOANNE);
    let deal = w.hold("150", DEAL);
    let end = w.c.deal(&deal).unwrap().until;
    let longest = w.e.ledger().timestamp() + 90 * 24 * 60 * 60;
    let more = |who, deal: u64, until: u64| w.approve(&passkey(who), "more time", &[deal.to_be_bytes(), until.to_be_bytes()].concat());

    // Not Joanne, not another date than the approved one, not another deal, and not another step.
    refused!(w.c.try_more_time(&deal, &(end + WEEK), &more(JOANNE, deal, end + WEEK)));
    refused!(w.c.try_more_time(&deal, &(end + WEEK + 1), &more(MARIA, deal, end + WEEK)), WrongApproval);
    refused!(w.c.try_more_time(&deal, &(end + WEEK), &more(MARIA, deal + 1, end + WEEK)), WrongApproval);
    refused!(w.c.try_more_time(&deal, &(end + WEEK), &w.step(MARIA, "release", deal)), WrongApproval);
    // Not sooner, not the same again, and not further than a new deal could go.
    for until in [0, end - 1, end, longest + 1] {
        refused!(w.c.try_more_time(&deal, &until, &more(MARIA, deal, until)), BadDeadline);
    }

    let approval = more(MARIA, deal, end + WEEK);
    w.c.more_time(&deal, &(end + WEEK), &approval);
    assert_eq!((w.c.deal(&deal).unwrap().until, w.stage(deal), w.balance(MARIA)), (end + WEEK, Stage::Working, 50 * USDC));
    refused!(w.c.try_more_time(&deal, &(end + WEEK), &approval), BadDeadline);

    // Past the first deadline the money stays, and her reply still counts.
    w.later(WEEK + 1);
    refused!(w.c.try_settle(&deal), TooEarly);
    w.c.deliver(&w.reply(JOANNE, DEAL), &deal);
    let late = end + 2 * WEEK;
    refused!(w.c.try_more_time(&deal, &late, &more(MARIA, deal, late)), WrongStage);
}

#[test]
fn a_deadline_that_passed_cannot_be_moved() {
    let w = World::new();
    w.open_with(MARIA, 200);
    let deal = w.hold("150", DEAL);
    w.later(WEEK + 1);
    let until = w.e.ledger().timestamp() + WEEK;
    let subject = [deal.to_be_bytes(), until.to_be_bytes()].concat();
    refused!(w.c.try_more_time(&deal, &until, &w.approve(&passkey(MARIA), "more time", &subject)), WrongStage);
}

#[test]
fn silence_pays_the_worker() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(JOANNE);
    let deal = w.hold("150", DEAL);
    refused!(w.c.try_object(&deal, &w.step(MARIA, "object", deal)), WrongStage);
    w.later(WEEK);
    w.c.deliver(&w.reply(JOANNE, DEAL), &deal);
    w.later(DELAY - 1);
    refused!(w.c.try_settle(&deal), TooEarly);
    w.later(1);
    refused!(w.c.try_object(&deal, &w.step(MARIA, "object", deal)), WrongStage);
    w.c.settle(&deal);
    assert_eq!((w.balance(JOANNE), w.stage(deal)), (150 * USDC, Stage::Paid));
}

#[test]
fn an_objection_holds_the_money_until_one_gives_in() {
    let w = World::new();
    w.open_with(MARIA, 200);
    w.open(JOANNE);
    for (id, who, step, owner) in [(DEAL, JOANNE, "refund", MARIA), (OTHER, MARIA, "release", JOANNE)] {
        let before = w.balance(owner);
        let deal = w.hold("50", id);
        w.c.deliver(&w.reply(JOANNE, id), &deal);
        refused!(w.c.try_object(&deal, &w.step(JOANNE, "object", deal)));
        w.c.object(&deal, &w.step(MARIA, "object", deal));
        w.later(100 * DELAY);
        refused!(w.c.try_settle(&deal), WrongStage);
        // Another reply cannot start the clock again.
        refused!(w.c.try_deliver(&w.reply(JOANNE, id), &deal), WrongStage);
        // Each can only give up their own claim.
        refused!(w.c.try_refund(&deal, &w.step(MARIA, "refund", deal)));
        refused!(w.c.try_release(&deal, &w.step(JOANNE, "release", deal)));
        let approval = w.step(who, step, deal);
        if who == JOANNE { w.c.refund(&deal, &approval) } else { w.c.release(&deal, &approval) }
        let gained = if owner == MARIA { 0 } else { 50 * USDC };
        assert_eq!(w.balance(owner), before + gained);
        w.e.ledger().with_mut(|l| l.timestamp = NOW);
    }
    assert_eq!(w.balance(MARIA) + w.balance(JOANNE), w.token.balance(&w.c.address));
}

/// Runs the built contract, as the network would. Build it first and set INBUX_WASM.
#[test]
fn cost_of_a_payment() {
    let Ok(path) = std::env::var("INBUX_WASM") else { return println!("skipped: INBUX_WASM is not set") };
    let wasm = std::fs::read(path).unwrap();
    let w = World::with(|e, setup| e.register(&wasm[..], (setup,)));
    w.open_with(MARIA, 50);
    println!("open: {} instructions", {
        w.open(JOANNE);
        w.e.cost_estimate().budget().cpu_instruction_cost()
    });
    w.pay(MARIA, "20", JOANNE);
    let budget = w.e.cost_estimate().budget();
    println!("pay: {} instructions, {} bytes", budget.cpu_instruction_cost(), budget.memory_bytes_cost());
    assert!(budget.cpu_instruction_cost() < 200_000_000);
    assert_eq!(w.balance(JOANNE), 20 * USDC);
    let deal = w.hold("20", DEAL);
    println!("hold: {} instructions", w.e.cost_estimate().budget().cpu_instruction_cost());
    w.c.deliver(&w.reply(JOANNE, DEAL), &deal);
    println!("deliver: {} instructions", w.e.cost_estimate().budget().cpu_instruction_cost());
    w.c.release(&deal, &w.step(MARIA, "release", deal));
    assert_eq!(w.balance(JOANNE), 40 * USDC);
}
