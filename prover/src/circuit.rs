//! Two statements about the hidden start of a signed email header. Everything from
//! block `blocks` onward is public and is hashed by the contract, which also checks
//! the provider's signature over the whole.
//!
//! * `Pay`: the subject is "send <amount> [usdc] to <address>", or, to start a deal,
//!   "hold <amount> [usdc] for <address>" with ": <what for>" after it if the sender
//!   likes. Public: both ids, the amount, which of the two it is, and for a deal the
//!   email's Message-ID, which replies will name. Both people stay hidden.
//! * `Own`: public: the sender's id and the whole subject. Used to open an account,
//!   recover it, or withdraw to a Stellar address, where the subject names nobody.
//!   The subject of a reply names somebody, so it may be left out: then it reads as empty.
//!
//! Relaxed DKIM canonicalization leaves a line break only between headers, so
//! "\r\nfrom:" can only be the start of a real From header.
use crate::identity::{self, MAX_ADDRESS, PACK};
use crate::sha256::{compress_gadget, initial_state, Word};
use crate::{bit, constant, sum_bits, Bit, Cs, Num, R};
use ark_bls12_381::Fr;
use ark_crypto_primitives::sponge::poseidon::PoseidonConfig;
use ark_ff::{BigInteger, PrimeField};
use ark_r1cs_std::prelude::*;
use ark_relations::r1cs::{ConstraintSynthesizer, ConstraintSystemRef};

pub const MAX_BLOCKS: usize = 10;
pub const FROM_WINDOW: usize = 176;
pub const MAX_AMOUNT: usize = 12;
pub const MAX_SUBJECT: usize = 4 * PACK;
pub const FROM: &[u8] = b"\r\nfrom:";
pub const SUBJECT: &[u8] = b"\r\nsubject:";
pub const SEND: &[u8] = b"\r\nsubject:send ";
pub const HOLD: &[u8] = b"\r\nsubject:hold ";
pub const USDC: &[u8] = b" usdc";
pub const TO: &[u8] = b" to ";
pub const FOR: &[u8] = b" for ";
pub const MESSAGE_ID: &[u8] = b"\r\nmessage-id:";
pub const MAX_MESSAGE_ID: usize = 3 * PACK;
const DOMAIN: &[u8] = b"gmail.com";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Pay,
    Own,
}

/// Where things are in the header. A wrong value cannot prove anything false; it
/// only makes the proof fail.
#[derive(Clone, Debug)]
pub struct Layout {
    pub from: usize,
    pub from_line: usize,
    pub from_address: usize,
    pub from_len: usize,
    pub bracketed: bool,
    pub subject: usize,
    pub subject_len: usize,
    pub amount_len: usize,
    pub long_form: bool,
    /// A deal, not a payment.
    pub hold: bool,
    pub message_id: usize,
    pub message_id_len: usize,
    /// Whether the subject is public.
    pub shown: bool,
    pub to_len: usize,
    pub from_normalized: Vec<u8>,
    pub to_normalized: Vec<u8>,
}

#[derive(Clone)]
pub struct EmailCircuit {
    pub kind: Kind,
    pub header: Vec<u8>,
    pub blocks: usize,
    pub layout: Layout,
    /// The server's pepper for `Pay`, the owner's recovery code for `Own`.
    pub secret: Fr,
    pub config: PoseidonConfig<Fr>,
    pub public: Vec<Fr>,
}

fn num(b: &Bit) -> Num {
    Num::from(b.clone())
}

/// Lower-cases an ASCII byte given as bits.
fn lowercase(b: &[Bit]) -> R<Num> {
    let at_least_1 = Bit::kary_or(&b[..5])?;
    let above_26 = &(&b[4] & &b[3]) & &(&b[2] | &(&b[1] & &b[0]));
    let upper = Bit::kary_and(&[!&b[7], b[6].clone(), !&b[5], at_least_1, !&above_26])?;
    Ok(sum_bits(b) + num(&upper) * Fr::from(32u64))
}

/// `values[at..at + len]` for a hidden `at`, zero past the end. Returns `at` too.
fn window(cs: &Cs, values: &[Num], at: usize, len: usize) -> R<(Vec<Num>, Num)> {
    let levels = usize::BITS as usize - (values.len() - 1).leading_zeros() as usize;
    let (mut current, mut index) = (values.to_vec(), Num::zero());
    for level in (0..levels).rev() {
        let (choice, step) = (num(&bit(cs, at >> level & 1 == 1)?), 1usize << level);
        index += &choice * Fr::from(step as u64);
        let get = |i: usize| current.get(i).cloned().unwrap_or(Num::zero());
        current = (0..len + step - 1).map(|i| get(i) + &choice * (get(i + step) - get(i))).collect();
    }
    current.truncate(len);
    Ok((current, index))
}

fn one_hot(cs: &Cs, len: usize, at: usize) -> R<Vec<Num>> {
    let v = (0..len).map(|i| Ok(num(&bit(cs, i == at)?))).collect::<R<Vec<_>>>()?;
    v.iter().fold(Num::zero(), |a, b| a + b).enforce_equal(&Num::one())?;
    Ok(v)
}
fn position(one_hot: &[Num]) -> Num {
    one_hot.iter().enumerate().fold(Num::zero(), |a, (i, x)| a + x * Fr::from(i as u64))
}
fn pick(one_hot: &[Num], values: &[Num]) -> Num {
    one_hot.iter().zip(values).fold(Num::zero(), |a, (x, v)| a + x * v)
}
fn literal(values: &[Num], text: &[u8]) -> R<()> {
    values.iter().zip(text).try_for_each(|(v, c)| v.enforce_equal(&constant(*c as u64)))
}
fn is_char(v: &Num, c: u8) -> R<Num> {
    Ok(num(&v.is_eq(&constant(c as u64))?))
}
fn zero_if(condition: &Num, value: Num) -> R<()> {
    (condition * value).enforce_equal(&Num::zero())
}
fn pack(values: &[Num]) -> Vec<Num> {
    let horner = |c: &[Num]| c.iter().rev().fold(Num::zero(), |a, b| a * Fr::from(256u64) + b);
    values.chunks(PACK).map(horner).collect()
}

/// Reads the address of hidden length `len` at `values[0..]`, checks it is a Gmail
/// address and returns its normalized form, packed, with the one-hot length.
fn address(
    cs: &Cs,
    config: &PoseidonConfig<Fr>,
    values: &[Num],
    len: usize,
    normalized: &[u8],
) -> R<(Vec<Num>, Vec<Num>)> {
    let length = one_hot(cs, MAX_ADDRESS + 1, len)?;
    let mut inside = Num::one();
    let mut raw = vec![];
    for i in 0..MAX_ADDRESS {
        inside -= &length[i];
        let c = &inside * &values[i];
        for bad in b"<> \"\r,()" {
            c.enforce_not_equal(&constant(*bad as u64))?;
        }
        raw.push((c, inside.clone()));
    }
    // Dots and anything after a plus do not matter in the part before the @.
    let (mut before_at, mut plus_seen, mut at_count) = (Num::one(), Num::zero(), Num::zero());
    let mut kept = vec![];
    for (i, (c, inside)) in raw.iter().enumerate() {
        let at = is_char(c, b'@')?;
        before_at -= &at;
        at_count += &at;
        let plus = is_char(c, b'+')?;
        plus_seen = &plus_seen + &plus - &plus_seen * &plus;
        let dropped = Num::one() - (Num::one() - is_char(c, b'.')?) * (Num::one() - &plus_seen);
        kept.push(inside * (Num::one() - &before_at * dropped));
        let after = |k: usize| raw.get(i + 1 + k).map_or(Num::zero(), |x| x.0.clone());
        for (k, d) in DOMAIN.iter().enumerate() {
            zero_if(&at, after(k) - constant(*d as u64))?;
        }
        zero_if(&at, after(DOMAIN.len()))?;
    }
    at_count.enforce_equal(&Num::one())?;

    // `clean` must be the kept characters in order: compare both as polynomials at
    // a point that depends on both.
    let clean_length = one_hot(cs, MAX_ADDRESS + 1, normalized.len().min(MAX_ADDRESS))?;
    let mut clean = vec![];
    let mut clean_inside = vec![];
    let mut inside = Num::one();
    for i in 0..MAX_ADDRESS {
        inside -= &clean_length[i];
        let x = normalized.get(i).copied().unwrap_or(0);
        let bits = (0..8).map(|j| bit(cs, x >> j & 1 == 1)).collect::<R<Vec<_>>>()?;
        let c = sum_bits(&bits);
        zero_if(&(Num::one() - &inside), c.clone())?;
        clean.push(c);
        clean_inside.push(inside.clone());
    }
    let raw: Vec<Num> = raw.into_iter().map(|x| x.0).collect();
    let packed = pack(&clean);
    let point = identity::hash_gadget(cs, config, &[&[constant(4)][..], &pack(&raw), &packed].concat())?;
    let evaluate = |chars: &[Num], keep: &[Num]| {
        chars.iter().zip(keep).fold(Num::zero(), |acc, (c, k)| &acc + k * (&acc * &point + c - &acc))
    };
    evaluate(&raw, &kept).enforce_equal(&evaluate(&clean, &clean_inside))?;
    let count = |v: &[Num]| v.iter().fold(Num::zero(), |a, b| a + b);
    count(&kept).enforce_equal(&count(&clean_inside))?;
    Ok((packed, length))
}

/// The text of hidden length `len` at the start of `line`, zero after it, with the
/// one-hot length. If `whole`, it must be all of the header's value.
fn header_value(cs: &Cs, line: &[Num], max: usize, len: usize, whole: &Num) -> R<(Vec<Num>, Vec<Num>)> {
    let length = one_hot(cs, max + 1, len)?;
    let mut inside = Num::one();
    let mut text = vec![];
    for i in 0..max {
        inside -= &length[i];
        let c = &inside * &line[i];
        c.enforce_not_equal(&constant(13))?;
        text.push(c);
    }
    zero_if(whole, pick(&length, line) - constant(13))?;
    Ok((text, length))
}

impl EmailCircuit {
    /// Hashes the hidden blocks and returns their bytes, lower-cased, zero after the
    /// last block in use. Checks public inputs 0 to 2.
    fn header(&self, cs: &Cs, public: &[Num]) -> R<Vec<Num>> {
        let used = one_hot(cs, MAX_BLOCKS + 1, self.blocks)?;
        used[0].enforce_equal(&Num::zero())?;
        let mut state = initial_state();
        let (mut high, mut low, mut active) = (Num::zero(), Num::zero(), Num::one());
        let mut bytes = vec![];
        for b in 0..MAX_BLOCKS {
            active -= &used[b];
            let block = self.header[64 * b..64 * (b + 1)]
                .iter()
                .map(|x| (0..8).map(|j| bit(cs, x >> j & 1 == 1)).collect::<R<Vec<_>>>())
                .collect::<R<Vec<_>>>()?;
            let words: Vec<Word> =
                (0..16).map(|w| (0..32).map(|i| block[4 * w + 3 - i / 8][i % 8].clone()).collect()).collect();
            state = compress_gadget(&state, &words)?;
            let half = |from: usize| {
                state[from..from + 4].iter().fold(Num::zero(), |a, w| a * Fr::from(1u64 << 32) + sum_bits(w))
            };
            high += &used[b + 1] * half(0);
            low += &used[b + 1] * half(4);
            for b in &block {
                bytes.push(&active * lowercase(b)?);
            }
        }
        high.enforce_equal(&public[0])?;
        low.enforce_equal(&public[1])?;
        position(&used).enforce_equal(&public[2])?;
        Ok(bytes)
    }

    /// The address in the From header, normalized and packed.
    fn sender(&self, cs: &Cs, bytes: &[Num]) -> R<Vec<Num>> {
        let l = &self.layout;
        let (line, _) = window(cs, bytes, l.from, FROM_WINDOW)?;
        literal(&line, FROM)?;
        // The first line break after the name of the header ends it.
        let end = one_hot(cs, FROM_WINDOW - 1, l.from_line)?;
        let mut open = Num::one();
        for i in 0..FROM_WINDOW - 1 {
            open -= &end[i];
            if i < FROM.len() {
                end[i].enforce_equal(&Num::zero())?;
                continue;
            }
            zero_if(&end[i], &line[i] - constant(13))?;
            zero_if(&end[i], &line[i + 1] - constant(10))?;
            zero_if(&open, is_char(&line[i], b'\r')?)?;
        }
        // Either "from:a@b" or "from:Any Name <a@b>", with the address last.
        let (field, at) = window(cs, &line, l.from_address - 1, MAX_ADDRESS + 2)?;
        let bracketed = num(&bit(cs, l.bracketed)?);
        field[0].enforce_equal(&(constant(b':' as u64) + &bracketed * Fr::from((b'<' - b':') as u64)))?;
        zero_if(&(Num::one() - &bracketed), &at - constant(FROM.len() as u64 - 1))?;
        let (packed, length) = address(cs, &self.config, &field[1..], l.from_len, &l.from_normalized)?;
        (&at + constant(1) + position(&length) + &bracketed).enforce_equal(&position(&end))?;
        zero_if(&bracketed, pick(&length, &field[1..]) - constant(b'>' as u64))?;
        Ok(packed)
    }

    fn payment(&self, cs: &Cs, bytes: &[Num], pepper: &Num, public: &[Num]) -> R<()> {
        let l = &self.layout;
        let rest = USDC.len() + FOR.len() + MAX_ADDRESS + 2;
        let (line, _) = window(cs, bytes, l.subject, SEND.len() + MAX_AMOUNT + rest)?;
        let hold = num(&bit(cs, l.hold)?);
        hold.enforce_equal(&public[2])?;
        let pays = Num::one() - &hold;
        for (v, (s, h)) in line.iter().zip(SEND.iter().zip(HOLD)) {
            v.enforce_equal(&(constant(*s as u64) + &hold * (Fr::from(*h) - Fr::from(*s))))?;
        }
        let line = &line[SEND.len()..];
        // The contract reads the amount; here it is only copied out.
        let length = one_hot(cs, MAX_AMOUNT + 1, l.amount_len)?;
        let mut inside = Num::one();
        let amount: Vec<Num> = (0..MAX_AMOUNT)
            .map(|i| {
                inside -= &length[i];
                &inside * &line[i]
            })
            .collect();
        pack(&amount)[0].enforce_equal(&public[1])?;
        let (line, at) = window(cs, line, l.amount_len, rest)?;
        at.enforce_equal(&position(&length))?;
        let long = num(&bit(cs, l.long_form)?);
        for (i, c) in USDC.iter().enumerate() {
            zero_if(&long, &line[i] - constant(*c as u64))?;
        }
        let skip = |line: &[Num], condition: &Num, from: usize, to: usize, len: usize| -> Vec<Num> {
            (0..len).map(|i| &line[from + i] + condition * (&line[to + i] - &line[from + i])).collect()
        };
        let line = skip(&line, &long, 0, USDC.len(), FOR.len() + MAX_ADDRESS + 2);
        for (i, c) in FOR.iter().enumerate() {
            zero_if(&hold, &line[i] - constant(*c as u64))?;
        }
        for (i, c) in TO.iter().enumerate() {
            zero_if(&pays, &line[i] - constant(*c as u64))?;
        }
        let field = skip(&line, &hold, TO.len(), FOR.len(), MAX_ADDRESS + 2);
        let (packed, length) = address(cs, &self.config, &field, l.to_len, &l.to_normalized)?;
        // The line ends after the address. In a deal a colon may follow instead.
        let after = pick(&length, &field);
        zero_if(&(&after - constant(13)), &after - constant(b':' as u64))?;
        zero_if(&pays, &after - constant(13))?;
        zero_if(&pays, pick(&length, &field[1..]) - constant(10))?;
        let code = identity::code_gadget(cs, &self.config, pepper, &packed)?;
        identity::id_gadget(cs, &self.config, &code, &packed)?.enforce_equal(&public[0])?;

        // A payment's Message-ID is not shown: both sides are zero.
        let (line, _) = window(cs, bytes, l.message_id, MESSAGE_ID.len() + MAX_MESSAGE_ID + 1)?;
        for (i, c) in MESSAGE_ID.iter().enumerate() {
            zero_if(&hold, &line[i] - constant(*c as u64))?;
        }
        let (text, length) = header_value(cs, &line[MESSAGE_ID.len()..], MAX_MESSAGE_ID, l.message_id_len, &hold)?;
        zero_if(&pays, position(&length))?;
        pack(&text).iter().zip(&public[3..]).try_for_each(|(a, b)| a.enforce_equal(b))
    }

    fn whole_subject(&self, cs: &Cs, bytes: &[Num], public: &[Num]) -> R<()> {
        let l = &self.layout;
        let (line, _) = window(cs, bytes, l.subject, SUBJECT.len() + MAX_SUBJECT + 2)?;
        let shown = num(&bit(cs, l.shown)?);
        for (i, c) in SUBJECT.iter().enumerate() {
            zero_if(&shown, &line[i] - constant(*c as u64))?;
        }
        let (text, length) = header_value(cs, &line[SUBJECT.len()..], MAX_SUBJECT, l.subject_len, &shown)?;
        zero_if(&(Num::one() - &shown), position(&length))?;
        pack(&text).iter().zip(public).try_for_each(|(a, b)| a.enforce_equal(b))
    }
}

impl ConstraintSynthesizer<Fr> for EmailCircuit {
    /// Public inputs: hash state (two halves), blocks used, sender id, then
    /// `Pay`: pepper commitment, recipient id, amount text, 1 for a deal, and its
    /// Message-ID (3). `Own`: subject (4), or zeros.
    fn generate_constraints(self, cs: ConstraintSystemRef<Fr>) -> R<()> {
        let public =
            self.public.iter().map(|x| Num::new_input(cs.clone(), || Ok(*x))).collect::<R<Vec<_>>>()?;
        let bytes = self.header(&cs, &public)?;
        let secret = Num::new_witness(cs.clone(), || Ok(self.secret))?;
        let sender = self.sender(&cs, &bytes)?;
        let code = match self.kind {
            Kind::Pay => {
                identity::hash_gadget(&cs, &self.config, &[constant(3), secret.clone()])?
                    .enforce_equal(&public[4])?;
                self.payment(&cs, &bytes, &secret, &public[5..])?;
                identity::code_gadget(&cs, &self.config, &secret, &sender)?
            }
            Kind::Own => {
                self.whole_subject(&cs, &bytes, &public[4..])?;
                secret
            }
        };
        identity::id_gadget(&cs, &self.config, &code, &sender)?.enforce_equal(&public[3])
    }
}

pub fn to_hex(x: &Fr) -> String {
    x.into_bigint().to_bytes_be().iter().map(|b| format!("{b:02x}")).collect()
}
