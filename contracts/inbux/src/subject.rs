//! Reads the plain text the proof exposes: amounts, commands and Stellar addresses.
//! The proof lower-cases everything.
pub const DECIMALS: u32 = 7;

/// "20", "$20" or "20.50", in the token's smallest unit. Must be above zero.
pub fn amount(text: &[u8]) -> Option<i128> {
    let text = text.strip_prefix(b"$").unwrap_or(text);
    let (mut total, mut decimals, mut digits) = (0i128, None, 0);
    for c in text {
        match (c, decimals) {
            (b'0'..=b'9', _) => {
                total = total.checked_mul(10)?.checked_add((c - b'0') as i128)?;
                digits += 1;
                decimals = decimals.map(|d: u32| d + 1);
            }
            (b'.', None) if digits > 0 => decimals = Some(0),
            _ => return None,
        }
    }
    let decimals = match decimals {
        Some(0) => return None,
        d => d.unwrap_or(0),
    };
    let scale = 10i128.checked_pow(DECIMALS.checked_sub(decimals)?)?;
    total.checked_mul(scale).filter(|x| *x > 0)
}

/// "send <amount> [usdc] to <address>": the amount and the address in capitals.
pub fn withdrawal(text: &[u8]) -> Option<(i128, [u8; 69], usize)> {
    let rest = text.strip_prefix(b"send ")?;
    let split = rest.iter().position(|c| *c == b' ')?;
    let amount = amount(&rest[..split])?;
    let rest = rest[split..].strip_prefix(b" usdc").unwrap_or(&rest[split..]);
    let address = rest.strip_prefix(b" to ")?;
    // G and C addresses have 56 characters. M addresses, which name one customer of
    // an exchange, have 69.
    if address.len() != 56 && address.len() != 69 {
        return None;
    }
    let mut out = [0; 69];
    for (o, c) in out.iter_mut().zip(address) {
        *o = c.to_ascii_uppercase();
    }
    Some((amount, out, address.len()))
}

/// The time Gmail signed the email: the last "; t=" in the signed header, because the
/// signature's own header always comes last.
pub fn signed_at(tail: &[u8]) -> Option<u64> {
    let start = tail.windows(4).rposition(|w| w == b"; t=")? + 4;
    let mut time = 0u64;
    for c in &tail[start..] {
        match c {
            b'0'..=b'9' => time = time.checked_mul(10)?.checked_add((c - b'0') as u64)?,
            _ => break,
        }
    }
    Some(time)
}

/// Whether the email is in the conversation that the email named `id` started. A reply
/// lists every email before it in its References header, which Gmail signs and which
/// comes after everything that is hidden.
pub fn answers(tail: &[u8], id: &[u8]) -> bool {
    const NAME: &[u8] = b"\r\nreferences:";
    let Some(start) = tail.windows(NAME.len()).position(|w| w == NAME) else { return false };
    let line = &tail[start + NAME.len()..];
    let end = line.windows(2).position(|w| w == b"\r\n").unwrap_or(line.len());
    line[..end].split(|c| *c == b' ').any(|x| x.eq_ignore_ascii_case(id))
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::format;

    #[test]
    fn amounts() {
        for (text, value) in
            [("20", 200_000_000), ("$20.50", 205_000_000), ("0.0000001", 1), ("007", 70_000_000)]
        {
            assert_eq!(amount(text.as_bytes()), Some(value), "{text}");
        }
        for text in
            ["", "$", "0", "0.0", "-5", "5.", ".5", "1,000", "1.2.3", "1.00000001", "$$5", "5$", "1e3", "5 "]
        {
            assert_eq!(amount(text.as_bytes()), None, "{text}");
        }
    }

    #[test]
    fn withdrawals() {
        let g = "gbbd47if6lwk7p7mdevscwr7dpuwv3ny3dtqevfl4nat4aqh3zllfla5";
        for text in [format!("send 5 usdc to {g}"), format!("send $5 to {g}")] {
            let (amount, address, length) = withdrawal(text.as_bytes()).unwrap();
            assert_eq!((amount, &address[..length]), (50_000_000, g.to_uppercase().as_bytes()));
        }
        for text in [
            format!("send 5 usdc to {g}x"),
            format!("send 5 eurc to {g}"),
            "send 5".into(),
            format!("send to {g}"),
        ] {
            assert!(withdrawal(text.as_bytes()).is_none(), "{text}");
        }
    }

    #[test]
    fn replies_name_the_emails_before_them() {
        let tail = b"xy\r\nreferences:<A@mail.gmail.com> <b@x>\r\nmime-version:1.0 <c@x>";
        for id in [&b"<a@mail.gmail.com>"[..], b"<b@x>"] {
            assert!(answers(tail, id));
        }
        for id in [&b"<c@x>"[..], b"a@mail.gmail.com", b"<b@x", b"<A@mail.gmail.com> <b@x>"] {
            assert!(!answers(tail, id));
        }
        assert!(!answers(b"references:<b@x>\r\n", b"<b@x>"));
    }

    #[test]
    fn signing_time_comes_from_the_last_header() {
        assert_eq!(signed_at(b"in-reply-to:; t=99\r\ndkim-signature:v=1; t=123; x=456; b="), Some(123));
        assert_eq!(signed_at(b"dkim-signature:v=1; b="), None);
    }
}
