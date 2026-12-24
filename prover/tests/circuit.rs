use ark_bls12_381::Fr;
use ark_relations::r1cs::{ConstraintSynthesizer, ConstraintSystem, OptimizationGoal};
use mailpay_prover::{circuit::*, identity, witness::prepare};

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
    for c in [build(Kind::Pay, MARIA, PAY), build(Kind::Own, MARIA, "open account 00ff")] {
        assert!(holds(&c));
        for i in 0..c.public.len() {
            let mut bad = c.clone();
            bad.public[i] += Fr::from(1u64);
            assert!(!holds(&bad), "public input {i}");
        }
    }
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
