//! RSA-2048 signature check (PKCS#1 v1.5, SHA-256, exponent 65537), the kind Gmail
//! puts on every email. Only public data is handled, so timing does not matter.
const LIMBS: usize = 32;
type Number = [u64; LIMBS]; // least significant limb first

const DIGEST_INFO: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00,
    0x04, 0x20,
];

fn read(bytes: &[u8; 256]) -> Number {
    let mut n = [0; LIMBS];
    for (limb, chunk) in n.iter_mut().zip(bytes.rchunks_exact(8)) {
        let mut b = [0; 8];
        b.copy_from_slice(chunk);
        *limb = u64::from_be_bytes(b);
    }
    n
}

fn at_least(a: &Number, b: &Number) -> bool {
    for i in (0..LIMBS).rev() {
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}

fn subtract(a: &mut Number, b: &Number) {
    let mut borrow = false;
    for i in 0..LIMBS {
        let (x, c1) = a[i].overflowing_sub(b[i]);
        let (x, c2) = x.overflowing_sub(borrow as u64);
        a[i] = x;
        borrow = c1 | c2;
    }
}

/// Montgomery product a * b / 2^2048 mod n, where `inverse` is -1/n mod 2^64.
fn multiply(a: &Number, b: &Number, n: &Number, inverse: u64) -> Number {
    let mut t = [0u64; LIMBS + 2];
    for &bi in b {
        let mut carry = 0u128;
        for j in 0..LIMBS {
            let s = t[j] as u128 + a[j] as u128 * bi as u128 + carry;
            t[j] = s as u64;
            carry = s >> 64;
        }
        let s = t[LIMBS] as u128 + carry;
        t[LIMBS] = s as u64;
        t[LIMBS + 1] = (s >> 64) as u64;

        let m = t[0].wrapping_mul(inverse);
        let mut carry = (t[0] as u128 + m as u128 * n[0] as u128) >> 64;
        for j in 1..LIMBS {
            let s = t[j] as u128 + m as u128 * n[j] as u128 + carry;
            t[j - 1] = s as u64;
            carry = s >> 64;
        }
        let s = t[LIMBS] as u128 + carry;
        t[LIMBS - 1] = s as u64;
        t[LIMBS] = t[LIMBS + 1] + (s >> 64) as u64;
    }
    let mut r = [0; LIMBS];
    r.copy_from_slice(&t[..LIMBS]);
    if t[LIMBS] != 0 || at_least(&r, n) {
        subtract(&mut r, n);
    }
    r
}

/// A modulus must be odd and use all 2048 bits.
pub fn is_modulus(modulus: &[u8; 256]) -> bool {
    modulus[0] >> 7 == 1 && modulus[255] & 1 == 1
}

pub fn verify(modulus: &[u8; 256], signature: &[u8; 256], digest: &[u8; 32]) -> bool {
    let (n, s) = (read(modulus), read(signature));
    if !is_modulus(modulus) || at_least(&s, &n) {
        return false;
    }
    let mut inverse = 1u64;
    for _ in 0..6 {
        inverse = inverse.wrapping_mul(2u64.wrapping_sub(n[0].wrapping_mul(inverse)));
    }
    let inverse = inverse.wrapping_neg();

    // R = 2^2048. Start from R mod n, double 64 times, then square five times: each
    // Montgomery squaring doubles the exponent, giving 2^(64*32) R = R^2 mod n.
    let mut r2 = [0; LIMBS];
    subtract(&mut r2, &n);
    for _ in 0..64 {
        let overflow = r2[LIMBS - 1] >> 63 == 1;
        for i in (1..LIMBS).rev() {
            r2[i] = r2[i] << 1 | r2[i - 1] >> 63;
        }
        r2[0] <<= 1;
        if overflow || at_least(&r2, &n) {
            subtract(&mut r2, &n);
        }
    }
    for _ in 0..5 {
        r2 = multiply(&r2, &r2, &n, inverse);
    }

    let base = multiply(&s, &r2, &n, inverse);
    let mut x = base;
    for _ in 0..16 {
        x = multiply(&x, &x, &n, inverse);
    }
    x = multiply(&x, &base, &n, inverse);
    let mut one = [0; LIMBS];
    one[0] = 1;
    x = multiply(&x, &one, &n, inverse);

    // The whole padded message is compared, so nothing can hide in the padding.
    let mut expected = [0xff; 256];
    expected[0] = 0;
    expected[1] = 1;
    expected[204] = 0;
    expected[205..224].copy_from_slice(&DIGEST_INFO);
    expected[224..].copy_from_slice(digest);
    x == read(&expected)
}
