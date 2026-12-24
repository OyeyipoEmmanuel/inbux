//! SHA-256 compression, natively and as constraints. The contract continues the
//! hash from the state proven here, so padding is not part of the circuit.
use crate::{bit, constant, sum_bits, Bit, Num, R};
use ark_bls12_381::Fr;
use ark_ff::{AdditiveGroup, BigInteger, Field, PrimeField};
use ark_r1cs_std::prelude::*;

pub const H0: [u32; 8] =
    [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub fn compress(state: &[u32; 8], block: &[u8]) -> [u32; 8] {
    let mut w = [0u32; 64];
    for i in 0..16 {
        w[i] = u32::from_be_bytes(block[4 * i..4 * i + 4].try_into().unwrap());
    }
    for i in 16..64 {
        let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
        let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
    }
    let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
    for i in 0..64 {
        let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
        let t1 = h.wrapping_add(s1).wrapping_add((e & f) ^ (!e & g)).wrapping_add(K[i]).wrapping_add(w[i]);
        let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
        let t2 = s0.wrapping_add((a & b) ^ (a & c) ^ (b & c));
        (h, g, f, e, d, c, b, a) = (g, f, e, d.wrapping_add(t1), c, b, a, t1.wrapping_add(t2));
    }
    let v = [a, b, c, d, e, f, g, h];
    core::array::from_fn(|i| state[i].wrapping_add(v[i]))
}

/// A 32-bit word, least significant bit first.
pub type Word = Vec<Bit>;

pub fn initial_state() -> Vec<Word> {
    H0.iter().map(|h| (0..32).map(|i| Bit::constant(h >> i & 1 == 1)).collect()).collect()
}

fn rotr(w: &Word, n: usize) -> Word {
    (0..32).map(|i| w[(i + n) % 32].clone()).collect()
}
fn shr(w: &Word, n: usize) -> Word {
    (0..32).map(|i| w.get(i + n).cloned().unwrap_or(Bit::FALSE)).collect()
}
fn xor3(a: Word, b: Word, c: Word) -> R<Word> {
    (0..32).map(|i| Ok(&(&a[i] ^ &b[i]) ^ &c[i])).collect()
}

/// Reduces a sum of at most eight words modulo 2^32.
fn wrap(sum: Num) -> R<Word> {
    let value = sum.value().unwrap_or_default().into_bigint();
    let cs = sum.cs();
    if cs.is_none() {
        return Ok((0..32).map(|i| Bit::constant(value.get_bit(i))).collect());
    }
    let bits = (0..35).map(|i| bit(&cs, value.get_bit(i))).collect::<R<Vec<_>>>()?;
    sum_bits(&bits).enforce_equal(&sum)?;
    Ok(bits[..32].to_vec())
}

pub fn compress_gadget(state: &[Word], block: &[Word]) -> R<Vec<Word>> {
    let mut w = block.to_vec();
    for i in 16..64 {
        let s0 = xor3(rotr(&w[i - 15], 7), rotr(&w[i - 15], 18), shr(&w[i - 15], 3))?;
        let s1 = xor3(rotr(&w[i - 2], 17), rotr(&w[i - 2], 19), shr(&w[i - 2], 10))?;
        w.push(wrap(sum_bits(&w[i - 16]) + sum_bits(&s0) + sum_bits(&w[i - 7]) + sum_bits(&s1))?);
    }
    let mut v = state.to_vec();
    for i in 0..64 {
        let s1 = xor3(rotr(&v[4], 6), rotr(&v[4], 11), rotr(&v[4], 25))?;
        let s0 = xor3(rotr(&v[0], 2), rotr(&v[0], 13), rotr(&v[0], 22))?;
        let (mut choose, mut majority, mut place) = (Num::zero(), Num::zero(), Fr::ONE);
        for j in 0..32 {
            let n = |k: usize| Num::from(v[k][j].clone());
            let (a, b, c, e, f, g) = (n(0), n(1), n(2), n(4), n(5), n(6));
            choose += (&e * (&f - &g) + &g) * place;
            let bc = &b * &c;
            majority += (&a * (&b + &c - &bc - &bc) + &bc) * place;
            place.double_in_place();
        }
        let t1 = sum_bits(&v[7]) + sum_bits(&s1) + choose + constant(K[i] as u64) + sum_bits(&w[i]);
        let new_a = wrap(&t1 + sum_bits(&s0) + majority)?;
        let new_e = wrap(&t1 + sum_bits(&v[3]))?;
        v.pop();
        v.insert(0, new_a);
        v[4] = new_e;
    }
    (0..8).map(|i| wrap(sum_bits(&v[i]) + sum_bits(&state[i]))).collect()
}
