use ark_bls12_381::Fr;
use ark_relations::r1cs::{ConstraintSynthesizer, ConstraintSystem, OptimizationGoal};
use inbux_prover::{circuit::*, identity, witness::prepare};

fn email(from: &str, subject: &str) -> Vec<u8> {
    format!(
        "to:pay@example.com\r\nsubject:{subject}\r\nmessage-id:<CAF+abc123@mail.gmail.com>\r\ndate:Fri, 25 Dec 2026 10:00:00 +0100\r\nfrom:{from}\r\nmime-version:1.0\r\ndkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=20260707; h=to:subject:message-id:date:from; bh=x; b="
    )
    .into_bytes()
}
fn build(kind: Kind, from: &str, subject: &str) -> EmailCircuit {
    match prepare(kind, &email(from, subject), Fr::from(77u64), &identity::poseidon()) {
        Ok(p) => p.circuit,
        Err(e) => panic!("{e}: {from} {subject}"),
    }
}
fn holds(c: &EmailCircuit) -> bool {
    let cs = ConstraintSystem::<Fr>::new_ref();
    cs.set_optimization_goal(OptimizationGoal::Constraints);
    c.clone().generate_constraints(cs.clone()).is_ok() && cs.is_satisfied().unwrap()
}
fn id(address: &str) -> Fr {
    let c = identity::poseidon();
    let a = identity::normalize(address).unwrap();
    identity::id(&c, identity::code(&c, Fr::from(77u64), &a), &a)
}

const MARIA: &str = "Maria Lopez <maria.lopez@gmail.com>";
const PAY: &str = "Send 20 USDC to joanne@gmail.com";

#[test]
fn reads_payments_however_they_are_written() {
    for (from, subject, to, amount) in [
        (MARIA, PAY, "joanne@gmail.com", "20"),
        ("marialopez@gmail.com", "send $20.50 to Jo.Anne+shop@Gmail.com", "joanne@gmail.com", "$20.50"),
        (
            "\"Lopez, Maria <x@y>\" <Maria.Lopez@gmail.com>",
            "SEND 999999999.99 usdc to a@gmail.com",
            "a@gmail.com",
            "999999999.99",
        ),
    ] {
        let c = build(Kind::Pay, from, subject);
        assert!(holds(&c), "{subject}");
        assert_eq!(c.public[3], id("marialopez@gmail.com"));
        assert_eq!(c.public[5], id(to));
        assert_eq!(c.public[6], identity::pack(amount.as_bytes())[0]);
    }
}

#[test]
fn every_public_value_is_bound() {
    for c in [build(Kind::Pay, MARIA, PAY), build(Kind::Pay, MARIA, HOLD), build(Kind::Own, MARIA, REPLY), build(Kind::Own, MARIA, "open account 00ff")] {
        assert!(holds(&c));
        for i in 0..c.public.len() {
            let mut bad = c.clone();
            bad.public[i] += Fr::from(1u64);
            assert!(!holds(&bad), "public input {i}");
        }
    }
}

const HOLD: &str = "Hold $200 for Jo.Anne@gmail.com: logo, for the \"new\" shop <3";
const REPLY: &str = "Re: Hold $200 for joanne@gmail.com: logo";

#[test]
fn a_deal_shows_which_email_it_is_and_a_payment_does_not() {
    let zero = Fr::from(0u64);
    let mut id = b"<caf+abc123@mail.gmail.com>".to_vec();
    id.resize(93, 0);
    for subject in [HOLD, "hold 200 USDC for joanne@gmail.com", "HOLD 200 for joanne@gmail.com:"] {
        let c = build(Kind::Pay, MARIA, subject);
        assert!(holds(&c), "{subject}");
        assert_eq!(c.public[5], self::id("joanne@gmail.com"));
        assert_eq!(c.public[7], Fr::from(1u64));
        assert_eq!(c.public[8..], identity::pack(&id));
        // It can neither pass as a payment nor hide or shorten its Message-ID.
        let mut bad = c.clone();
        bad.layout.hold = false;
        bad.public[7] = zero;
        assert!(!holds(&bad));
        let mut bad = c.clone();
        bad.layout.message_id_len -= 1;
        id[26] = 0;
        bad.public.splice(8.., identity::pack(&id));
        assert!(!holds(&bad));
        id[26] = b'>';
    }
    let mut c = build(Kind::Pay, MARIA, PAY);
    assert_eq!(c.public[7..], [zero; 4]);
    c.layout.hold = true;
    c.public[7] = Fr::from(1u64);
    assert!(!holds(&c));
}

#[test]
fn a_reply_does_not_show_its_subject() {
    let long = format!("Re: {HOLD}{}", "and more ".repeat(12));
    for subject in [REPLY, &long] {
        let c = build(Kind::Own, "joanne@gmail.com", subject);
        assert!(holds(&c));
        assert_eq!(c.public[3], identity::id(&c.config, c.secret, "joanne@gmail.com"));
        assert_eq!(c.public[4..], [Fr::from(0u64); 4]);
    }
    // Hiding a subject cannot turn it into another one.
    let mut c = build(Kind::Own, MARIA, REPLY);
    let mut open = b"open account".to_vec();
    open.resize(MAX_SUBJECT, 0);
    c.public.splice(4.., identity::pack(&open));
    assert!(!holds(&c));
}

#[test]
fn a_name_cannot_pose_as_the_sender() {
    let mut c = build(Kind::Pay, "\"x <victim@gmail.com>\" <thief@gmail.com>", PAY);
    assert!(holds(&c));
    c.layout.from_address = b"\r\nfrom:\"x <".len();
    c.layout.from_len = "victim@gmail.com".len();
    c.layout.from_normalized = b"victim@gmail.com".to_vec();
    c.public[3] = id("victim@gmail.com");
    assert!(!holds(&c));
}

#[test]
fn the_subject_cannot_pose_as_the_sender() {
    // An address in the subject line sits in another header, after a line break.
    let mut c = build(Kind::Own, "thief@gmail.com", "hello <victim@gmail.com>");
    assert!(holds(&c));
    c.layout.from = c.layout.subject;
    assert!(!holds(&c));
}

#[test]
fn normalization_cannot_invent_an_address() {
    for forged in
        ["marialope@gmail.com", "marialopezz@gmail.com", "zepolairam@gmail.com", "maria.lopez@gmail.com"]
    {
        let mut c = build(Kind::Own, MARIA, "hi");
        c.layout.from_normalized = forged.as_bytes().to_vec();
        let mut bytes = forged.as_bytes().to_vec();
        bytes.resize(64, 0);
        let items = [vec![Fr::from(2u64), c.secret], identity::pack(&bytes)].concat();
        c.public[3] = identity::hash(&c.config, &items);
        assert!(!holds(&c), "{forged}");
    }
}

#[test]
fn other_mail_is_refused_before_proving() {
    let config = identity::poseidon();
    for (from, subject) in [
        ("maria@evil.com", PAY),
        ("maria@gmail.com.evil.com", PAY),
        (MARIA, "Send 20 USDC to joanne@outlook.com"),
        (MARIA, "Lunch?"),
        (MARIA, "Send 20"),
        (MARIA, REPLY),
        (MARIA, "Hold 20 to joanne@gmail.com"),
        (MARIA, "Send 20 for joanne@gmail.com"),
        (MARIA, "Send 20 to joanne@gmail.com: lunch"),
        (MARIA, "Hold 20 for joanne@gmail.com.evil.com: logo"),
        (MARIA, "Hold 20 for joanne@gmail.com logo"),
    ] {
        assert!(prepare(Kind::Pay, &email(from, subject), Fr::from(1u64), &config).is_err(), "{subject}");
    }
}

#[test]
fn size_is_known() {
    for kind in [Kind::Pay, Kind::Own] {
        let cs = ConstraintSystem::<Fr>::new_ref();
        cs.set_optimization_goal(OptimizationGoal::Constraints);
        build(kind, MARIA, PAY).generate_constraints(cs.clone()).unwrap();
        println!("{kind:?}: {} constraints", cs.num_constraints());
        assert!(cs.num_constraints() < 330_000);
    }
}
