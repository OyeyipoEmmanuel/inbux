//! How an email address becomes an account id.
//!
//! code = H(1, pepper, address)   the owner's recovery code
//! id   = H(2, code, address)     what the public sees
//!
//! Addresses are easy to guess, so without the code an id could be matched to a
//! person. With the code, its owner can prove the account is theirs without us.
use crate::{constant, Cs, Num, R};
use ark_bls12_381::Fr;
use ark_crypto_primitives::sponge::{
    constraints::CryptographicSpongeVar,
    poseidon::{constraints::PoseidonSpongeVar, find_poseidon_ark_and_mds, PoseidonConfig, PoseidonSponge},
    CryptographicSponge,
};
use ark_ff::PrimeField;

pub const MAX_ADDRESS: usize = 64;
/// Bytes that fit in one field element.
pub const PACK: usize = 31;

pub fn poseidon() -> PoseidonConfig<Fr> {
    let (ark, mds) = find_poseidon_ark_and_mds::<Fr>(255, 2, 8, 57, 0);
    PoseidonConfig::new(8, 57, 5, mds, ark, 2, 1)
}

pub fn hash(config: &PoseidonConfig<Fr>, items: &[Fr]) -> Fr {
    let mut sponge = PoseidonSponge::new(config);
    for x in items {
        sponge.absorb(x);
    }
    sponge.squeeze_field_elements::<Fr>(1)[0]
}

pub fn hash_gadget(cs: &Cs, config: &PoseidonConfig<Fr>, items: &[Num]) -> R<Num> {
    let mut sponge = PoseidonSpongeVar::new(cs.clone(), config);
    for x in items {
        sponge.absorb(x)?;
    }
    Ok(sponge.squeeze_field_elements(1)?.remove(0))
}

pub fn pack(bytes: &[u8]) -> Vec<Fr> {
    bytes.chunks(PACK).map(Fr::from_le_bytes_mod_order).collect()
}

/// One mailbox has many spellings: `J.oe+shop@Gmail.com` is `joe@gmail.com`.
pub fn normalize(address: &str) -> Option<String> {
    let address = address.trim().to_ascii_lowercase();
    let (local, domain) = address.split_once('@')?;
    if domain != "gmail.com" || address.len() > MAX_ADDRESS {
        return None;
    }
    let local: String = local.split('+').next()?.chars().filter(|c| *c != '.').collect();
    let plain = |c: char| c.is_ascii_graphic() && !"<>\",@()".contains(c);
    (!local.is_empty() && local.chars().all(plain)).then(|| format!("{local}@{domain}"))
}

fn packed(normalized: &str) -> Vec<Fr> {
    let mut bytes = normalized.as_bytes().to_vec();
    bytes.resize(MAX_ADDRESS, 0);
    pack(&bytes)
}

pub fn code(config: &PoseidonConfig<Fr>, pepper: Fr, normalized: &str) -> Fr {
    hash(config, &[&[Fr::from(1u64), pepper][..], &packed(normalized)].concat())
}
pub fn id(config: &PoseidonConfig<Fr>, code: Fr, normalized: &str) -> Fr {
    hash(config, &[&[Fr::from(2u64), code][..], &packed(normalized)].concat())
}
/// Published once, so the server cannot switch to another secret.
pub fn pepper_commitment(config: &PoseidonConfig<Fr>, pepper: Fr) -> Fr {
    hash(config, &[Fr::from(3u64), pepper])
}

pub fn code_gadget(cs: &Cs, config: &PoseidonConfig<Fr>, pepper: &Num, address: &[Num]) -> R<Num> {
    hash_gadget(cs, config, &[&[constant(1), pepper.clone()][..], address].concat())
}
pub fn id_gadget(cs: &Cs, config: &PoseidonConfig<Fr>, code: &Num, address: &[Num]) -> R<Num> {
    hash_gadget(cs, config, &[&[constant(2), code.clone()][..], address].concat())
}
