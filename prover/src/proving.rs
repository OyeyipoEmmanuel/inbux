//! Proving keys, proofs, and their encoding for the contract.
use crate::{
    circuit::*,
    identity,
    witness::{prepare, Prepared},
};
use ark_bls12_381::{Bls12_381, Fr};
use ark_groth16::{Groth16, ProvingKey, VerifyingKey};
use ark_serialize::{CanonicalDeserialize, CanonicalSerialize};
use ark_snark::SNARK;
use rand::rngs::OsRng;

pub type Key = ProvingKey<Bls12_381>;

/// Points as uncompressed big-endian bytes, the encoding Stellar uses.
pub struct VerifyingKeyBytes {
    pub alpha: Vec<u8>,
    pub beta: Vec<u8>,
    pub gamma: Vec<u8>,
    pub delta: Vec<u8>,
    pub ic: Vec<Vec<u8>>,
}
pub struct ProofBytes {
    pub a: Vec<u8>,
    pub b: Vec<u8>,
    pub c: Vec<u8>,
}

fn point<T: CanonicalSerialize>(p: &T) -> Vec<u8> {
    let mut v = vec![];
    p.serialize_uncompressed(&mut v).expect("writing to memory");
    v
}

/// Every email gives the same circuit, so the keys are made from an invented one.
fn example(kind: Kind) -> EmailCircuit {
    let subject = if kind == Kind::Pay { "Send 1 USDC to b@gmail.com" } else { "open account" };
    let signed = format!("to:x\r\nsubject:{subject}\r\nmessage-id:<1>\r\nfrom:a@gmail.com\r\nx:{}", "-".repeat(128));
    match prepare(kind, signed.as_bytes(), Fr::from(1u64), &identity::poseidon()) {
        Ok(p) => p.circuit,
        Err(e) => unreachable!("the example is valid: {e}"),
    }
}

/// Whoever runs this could keep the randomness and forge proofs. Real money needs a
/// ceremony with several independent people.
pub fn generate(kind: Kind) -> Key {
    Groth16::<Bls12_381>::circuit_specific_setup(example(kind), &mut OsRng).expect("a valid circuit").0
}
pub fn save(key: &Key, to: impl std::io::Write) -> std::io::Result<()> {
    key.serialize_uncompressed(to).map_err(std::io::Error::other)
}
/// The file is trusted: points are not checked again.
pub fn load(bytes: &[u8]) -> Result<Key, String> {
    Key::deserialize_uncompressed_unchecked(bytes).map_err(|e| e.to_string())
}
pub fn verifying_key(vk: &VerifyingKey<Bls12_381>) -> VerifyingKeyBytes {
    VerifyingKeyBytes {
        alpha: point(&vk.alpha_g1),
        beta: point(&vk.beta_g2),
        gamma: point(&vk.gamma_g2),
        delta: point(&vk.delta_g2),
        ic: vk.gamma_abc_g1.iter().map(point).collect(),
    }
}
pub fn prove(key: &Key, prepared: Prepared) -> Result<ProofBytes, String> {
    let proof = Groth16::<Bls12_381>::prove(key, prepared.circuit, &mut OsRng).map_err(|e| e.to_string())?;
    Ok(ProofBytes { a: point(&proof.a), b: point(&proof.b), c: point(&proof.c) })
}
