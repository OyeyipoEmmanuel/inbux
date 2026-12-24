//! Groth16 proof check over BLS12-381, using Stellar's built-in curve functions.
use soroban_sdk::crypto::bls12_381::{Bls12381Fr as Fr, Bls12381G1Affine as G1, Bls12381G2Affine as G2};
use soroban_sdk::{contracttype, vec, BytesN, Env, Vec};

#[contracttype]
#[derive(Clone)]
pub struct VerifyingKey {
    pub alpha: BytesN<96>,
    pub beta: BytesN<192>,
    pub gamma: BytesN<192>,
    pub delta: BytesN<192>,
    pub ic: Vec<BytesN<96>>,
}

#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: BytesN<96>,
    pub b: BytesN<192>,
    pub c: BytesN<96>,
}

/// The order of the scalar field, big-endian.
const ORDER: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05, 0x53,
    0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

/// A number and the same number plus `ORDER` are equal to the proof. Ids must be below
/// `ORDER`, or one account would have two names.
pub fn is_canonical(x: &BytesN<32>) -> bool {
    x.to_array() < ORDER
}

/// Fails the transaction if a point is not on its curve or in its subgroup.
pub fn verify(e: &Env, key: &VerifyingKey, proof: &Proof, public: &Vec<BytesN<32>>) -> bool {
    if key.ic.len() != public.len() + 1 {
        return false;
    }
    let bls = e.crypto().bls12_381();
    let (mut points, mut scalars) = (vec![e], vec![e]);
    for (point, x) in key.ic.iter().skip(1).zip(public.iter()) {
        points.push_back(G1::from_bytes(point));
        scalars.push_back(Fr::from_bytes(x));
    }
    let inputs = bls.g1_add(&G1::from_bytes(key.ic.get_unchecked(0)), &bls.g1_msm(points, scalars));
    bls.pairing_check(
        vec![
            e,
            -G1::from_bytes(proof.a.clone()),
            G1::from_bytes(key.alpha.clone()),
            inputs,
            G1::from_bytes(proof.c.clone()),
        ],
        vec![
            e,
            G2::from_bytes(proof.b.clone()),
            G2::from_bytes(key.beta.clone()),
            G2::from_bytes(key.gamma.clone()),
            G2::from_bytes(key.delta.clone()),
        ],
    )
}
