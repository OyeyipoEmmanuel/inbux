//! `setup <dir>` makes the proving keys. `serve <dir>` answers one JSON request per line.
use ark_bls12_381::Fr;
use ark_ff::PrimeField;
use inbux_prover::{circuit::*, identity, proving, witness::prepare};
use rand::{rngs::OsRng, RngCore};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{error::Error, fs, io::BufRead, path::Path};

const KINDS: [(Kind, &str); 2] = [(Kind::Pay, "pay"), (Kind::Own, "own")];

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Request {
    /// The account id and recovery code of an address.
    Identify {
        address: String,
        pepper: String,
    },
    /// The account id of someone who has their recovery code. Needs no server secret.
    Account {
        address: String,
        code: String,
    },
    Commit {
        pepper: String,
    },
    Prove {
        kind: String,
        signed: String,
        secret: String,
    },
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn unhex(s: &str) -> Result<Vec<u8>, String> {
    if !s.is_ascii() || !s.len().is_multiple_of(2) {
        return Err("not hex".into());
    }
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).map_err(|e| e.to_string()))
        .collect()
}
fn field(s: &str) -> Result<Fr, String> {
    Ok(Fr::from_be_bytes_mod_order(&unhex(s)?))
}

fn setup(dir: &Path) -> Result<(), Box<dyn Error>> {
    fs::create_dir_all(dir)?;
    for (kind, name) in KINDS {
        let key = proving::generate(kind);
        proving::save(&key, std::io::BufWriter::new(fs::File::create(dir.join(format!("{name}.key")))?))?;
        let vk = proving::verifying_key(&key.vk);
        let ic: Vec<String> = vk.ic.iter().map(|p| hex(p)).collect();
        let json = json!({ "alpha": hex(&vk.alpha), "beta": hex(&vk.beta), "gamma": hex(&vk.gamma), "delta": hex(&vk.delta), "ic": ic });
        fs::write(dir.join(format!("{name}.vk.json")), json.to_string())?;
        println!("{name}: key written");
    }
    Ok(())
}

fn answer(keys: &[proving::Key], line: &str) -> Result<Value, String> {
    let config = identity::poseidon();
    match serde_json::from_str(line).map_err(|e| e.to_string())? {
        Request::Commit { pepper } => {
            Ok(json!({ "commitment": to_hex(&identity::pepper_commitment(&config, field(&pepper)?)) }))
        }
        Request::Identify { address, pepper } => {
            let address = identity::normalize(&address).ok_or("not a Gmail address")?;
            let code = identity::code(&config, field(&pepper)?, &address);
            Ok(
                json!({ "address": address, "code": to_hex(&code), "id": to_hex(&identity::id(&config, code, &address)) }),
            )
        }
        Request::Account { address, code } => {
            let address = identity::normalize(&address).ok_or("not a Gmail address")?;
            Ok(json!({ "address": address, "id": to_hex(&identity::id(&config, field(&code)?, &address)) }))
        }
        Request::Prove { kind, signed, secret } => {
            let i = KINDS.iter().position(|k| k.1 == kind).ok_or("unknown kind")?;
            let p = prepare(KINDS[i].0, &unhex(&signed)?, field(&secret)?, &config)?;
            let public: Vec<String> = p.circuit.public.iter().map(to_hex).collect();
            let tail = hex(&p.tail);
            let proof = proving::prove(&keys[i], p)?;
            Ok(json!({ "public": public, "tail": tail,
                "proof": { "a": hex(&proof.a), "b": hex(&proof.b), "c": hex(&proof.c) } }))
        }
    }
}

fn serve(dir: &Path) -> Result<(), Box<dyn Error>> {
    let mut keys = vec![];
    for (_, name) in KINDS {
        keys.push(proving::load(&fs::read(dir.join(format!("{name}.key")))?)?);
    }
    println!("{}", json!({ "ready": true }));
    for line in std::io::stdin().lock().lines() {
        println!("{}", answer(&keys, &line?).unwrap_or_else(|e| json!({ "error": e })));
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().collect();
    let dir = Path::new(args.get(2).map(String::as_str).unwrap_or("keys"));
    match args.get(1).map(String::as_str) {
        Some("setup") => setup(dir),
        Some("serve") => serve(dir),
        Some("pepper") => {
            let mut b = [0u8; 31];
            OsRng.fill_bytes(&mut b);
            println!("{}", hex(&b));
            Ok(())
        }
        _ => Err("usage: inbux-prover setup|serve [dir] | pepper".into()),
    }
}
