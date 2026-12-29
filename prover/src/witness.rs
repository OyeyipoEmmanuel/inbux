//! Finds the pieces of a canonicalized, signed header and prepares a proof.
use crate::circuit::*;
use crate::identity::{self, normalize, MAX_ADDRESS};
use crate::sha256::{compress, H0};
use ark_bls12_381::Fr;
use ark_crypto_primitives::sponge::poseidon::PoseidonConfig;

/// The circuit for this email and the public remainder of its header.
pub struct Prepared {
    pub circuit: EmailCircuit,
    pub tail: Vec<u8>,
}

fn find(text: &[u8], needle: &[u8]) -> Option<usize> {
    text.windows(needle.len()).position(|w| w.eq_ignore_ascii_case(needle))
}

pub fn prepare(
    kind: Kind,
    signed: &[u8],
    secret: Fr,
    config: &PoseidonConfig<Fr>,
) -> Result<Prepared, &'static str> {
    let from = find(signed, FROM).ok_or("no From header")?;
    let from_line = 2 + find(&signed[from + 2..], b"\r\n").ok_or("From header is not complete")?;
    let line = &signed[from..from + from_line];
    let bracketed = line.ends_with(b">");
    let from_address = if bracketed {
        line.iter().rposition(|c| *c == b'<').ok_or("From has no address")? + 1
    } else {
        FROM.len()
    };
    let from_len = from_line - from_address - bracketed as usize;
    if from_line >= FROM_WINDOW - 1 || from_len > MAX_ADDRESS {
        return Err("the sender's name or address is too long");
    }
    let text = |b: &[u8]| std::str::from_utf8(b).ok().and_then(normalize);
    let sender =
        text(&line[from_address..from_address + from_len]).ok_or("the sender is not a Gmail address")?;

    let subject = find(signed, SUBJECT).ok_or("no subject")?;
    let value = &signed[subject + SUBJECT.len()..];
    let subject_len = find(value, b"\r\n").ok_or("the subject is not complete")?;
    let value = value[..subject_len].to_ascii_lowercase();
    let mut layout = Layout {
        from,
        from_line,
        from_address,
        from_len,
        bracketed,
        subject,
        subject_len: 0,
        amount_len: 0,
        long_form: false,
        hold: false,
        message_id: 0,
        message_id_len: 0,
        shown: true,
        to_len: 0,
        from_normalized: sender.clone().into_bytes(),
        to_normalized: vec![],
    };
    let mut public = vec![];
    match kind {
        Kind::Pay => {
            layout.hold = value.starts_with(&HOLD[SUBJECT.len()..]);
            let verb = if layout.hold { HOLD } else { SEND };
            let rest = value
                .strip_prefix(&verb[SUBJECT.len()..])
                .ok_or("the subject must start with \"Send\" or \"Hold\"")?;
            layout.amount_len = rest.iter().position(|c| *c == b' ').ok_or("the subject has no amount")?;
            if layout.amount_len > MAX_AMOUNT {
                return Err("the amount is too long");
            }
            let (amount, rest) = rest.split_at(layout.amount_len);
            layout.long_form = rest.starts_with(USDC);
            let rest = rest.strip_prefix(USDC).unwrap_or(rest);
            let to = if layout.hold {
                let rest = rest
                    .strip_prefix(FOR)
                    .ok_or("the subject must be \"Hold 20 USDC for name@gmail.com: what for\"")?;
                &rest[..rest.iter().position(|c| *c == b':').unwrap_or(rest.len())]
            } else {
                rest.strip_prefix(TO).ok_or("the subject must be \"Send 20 USDC to name@gmail.com\"")?
            };
            let recipient = text(to).ok_or("the recipient is not a Gmail address")?;
            layout.to_len = to.len();
            if layout.to_len > MAX_ADDRESS {
                return Err("the recipient's address is too long");
            }
            public.push(identity::pepper_commitment(config, secret));
            public.push(identity::id(config, identity::code(config, secret, &recipient), &recipient));
            public.extend(identity::pack(amount));
            layout.to_normalized = recipient.into_bytes();
            public.push(Fr::from(layout.hold as u64));
            let mut message_id = vec![];
            if layout.hold {
                layout.message_id = find(signed, MESSAGE_ID).ok_or("no Message-ID")?;
                let value = &signed[layout.message_id + MESSAGE_ID.len()..];
                layout.message_id_len = find(value, b"\r\n").ok_or("the Message-ID is not complete")?;
                if layout.message_id_len > MAX_MESSAGE_ID {
                    return Err("the Message-ID is too long");
                }
                message_id = value[..layout.message_id_len].to_ascii_lowercase();
            }
            message_id.resize(MAX_MESSAGE_ID, 0);
            public.extend(identity::pack(&message_id));
        }
        // Its subject names somebody, so nobody else should see it.
        Kind::Own if value.starts_with(b"re:") => {
            layout.shown = false;
            layout.subject = 0;
            public.extend([Fr::from(0u64); MAX_SUBJECT / identity::PACK]);
        }
        Kind::Own => {
            if subject_len > MAX_SUBJECT {
                return Err("the subject is too long");
            }
            layout.subject_len = subject_len;
            let mut padded = value;
            padded.resize(MAX_SUBJECT, 0);
            public.extend(identity::pack(&padded));
        }
    }
    let code = if kind == Kind::Pay { identity::code(config, secret, &sender) } else { secret };
    public.insert(0, identity::id(config, code, &sender));

    let mut end = from + from_line + 2;
    if layout.shown {
        end = end.max(subject + SUBJECT.len() + subject_len + 2);
    }
    if layout.hold {
        end = end.max(layout.message_id + MESSAGE_ID.len() + layout.message_id_len + 2);
    }
    let blocks = end.div_ceil(64);
    if blocks > MAX_BLOCKS {
        return Err("the email has too many headers; send a new, short email");
    }
    if blocks * 64 > signed.len() {
        return Err("the signed header is too short");
    }
    let (hidden, tail) = signed.split_at(blocks * 64);
    let state = hidden.chunks(64).fold(H0, |s, b| compress(&s, b));
    let half = |w: &[u32]| Fr::from(w.iter().fold(0u128, |a, x| a << 32 | *x as u128));
    public.splice(0..0, [half(&state[..4]), half(&state[4..]), Fr::from(blocks as u64)]);
    let mut header = hidden.to_vec();
    header.resize(64 * MAX_BLOCKS, 0);
    let circuit = EmailCircuit { kind, header, blocks, layout, secret, config: config.clone(), public };
    Ok(Prepared { circuit, tail: tail.to_vec() })
}
