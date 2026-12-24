// Circuits index several arrays at the same position.
#![allow(clippy::needless_range_loop)]

pub mod circuit;
pub mod identity;
pub mod proving;
pub mod sha256;
pub mod witness;

use ark_bls12_381::Fr;
use ark_ff::{AdditiveGroup, Field};
use ark_r1cs_std::{fields::fp::FpVar, prelude::*};
use ark_relations::r1cs::{ConstraintSystemRef, SynthesisError};

pub type R<T> = std::result::Result<T, SynthesisError>;
pub type Num = FpVar<Fr>;
pub type Bit = Boolean<Fr>;
pub type Cs = ConstraintSystemRef<Fr>;

pub(crate) fn constant(x: u64) -> Num {
    Num::constant(Fr::from(x))
}
pub(crate) fn bit(cs: &Cs, x: bool) -> R<Bit> {
    Bit::new_witness(cs.clone(), || Ok(x))
}
/// The number whose bits, least significant first, are `bits`.
pub(crate) fn sum_bits(bits: &[Bit]) -> Num {
    let (mut sum, mut place) = (Num::zero(), Fr::ONE);
    for b in bits {
        sum += Num::from(b.clone()) * place;
        place.double_in_place();
    }
    sum
}
