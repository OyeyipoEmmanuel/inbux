//! Checks that a passkey (fingerprint, face or device PIN) approved one exact action.
use crate::Error;
use soroban_sdk::{contracttype, Bytes, BytesN, Env};

/// What the browser returns from `navigator.credentials.get`.
#[contracttype]
#[derive(Clone)]
pub struct Approval {
    pub authenticator_data: Bytes,
    pub client_data: Bytes,
    pub signature: BytesN<64>,
    /// Unix seconds. Part of what is signed.
    pub expires: u64,
}

const PREFIX: &[u8] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";
const PRESENT_AND_VERIFIED: u8 = 0x05;
const LONGEST: u64 = 60 * 60;

/// The text a passkey signs for `action`, in base64url without padding.
fn encode(digest: &[u8; 32]) -> [u8; 43] {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = [0; 43];
    for (o, d) in out.chunks_mut(4).zip(digest.chunks(3)) {
        let at = |i: usize| d.get(i).copied().unwrap_or(0) as usize;
        let n = at(0) << 16 | at(1) << 8 | at(2);
        for (i, c) in o.iter_mut().enumerate() {
            *c = ALPHABET[n >> (18 - 6 * i) & 63];
        }
    }
    out
}

/// challenge = SHA-256(network id, contract address, action, expires). The first two
/// stop an approval from being used on another network or contract.
pub fn check(
    e: &Env,
    key: &BytesN<65>,
    site: &BytesN<32>,
    action: &Bytes,
    approval: &Approval,
) -> Result<(), Error> {
    let now = e.ledger().timestamp();
    if approval.expires < now || approval.expires > now + LONGEST {
        return Err(Error::ApprovalExpired);
    }
    let mut message = Bytes::from(e.ledger().network_id());
    message.append(&e.current_contract_address().to_string().to_bytes());
    message.append(action);
    message.extend_from_array(&approval.expires.to_be_bytes());
    let challenge = encode(&e.crypto().sha256(&message).to_array());

    let mut expected = Bytes::from_slice(e, PREFIX);
    expected.extend_from_array(&challenge);
    expected.push_back(b'"');
    let client = &approval.client_data;
    if client.len() < expected.len() || client.slice(..expected.len()) != expected {
        return Err(Error::WrongApproval);
    }
    // First the hash of the website the passkey belongs to, then the flags.
    let data = &approval.authenticator_data;
    if data.len() < 37 || data.slice(..32) != Bytes::from(site.clone()) {
        return Err(Error::WrongApproval);
    }
    if data.get_unchecked(32) & PRESENT_AND_VERIFIED != PRESENT_AND_VERIFIED {
        return Err(Error::WrongApproval);
    }
    let mut signed = data.clone();
    signed.append(&Bytes::from(e.crypto().sha256(client).to_bytes()));
    // Fails the transaction if the signature is wrong.
    e.crypto().secp256r1_verify(key, &e.crypto().sha256(&signed), &approval.signature);
    Ok(())
}
