/**
 * Puts test dollars and the contract on Stellar's test network.
 * Usage: npm run deploy -- gmail|simulated [file.wasm]
 * "gmail" accepts only emails signed with the key Gmail publishes. "simulated" accepts
 * only our stand-in, for tests. Set INBUX_SITE to the website's domain;
 * passkeys work only on that domain.
 */
import {
  Address, Asset, BASE_FEE, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, contract, rpc, xdr,
} from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Sender } from "../src/contract.ts";
import { readJson, secret, sha256, writeJson, type Deployment } from "../src/files.ts";
import { gmailKey, modulusOf } from "../src/dkim.ts";
import { Prover } from "../src/prover.ts";
import { SimulatedGmail } from "../src/simulated.ts";

const RPC = "https://soroban-testnet.stellar.org";
const kind = process.argv[2];
if (kind !== "gmail" && kind !== "simulated") throw new Error("Usage: npm run deploy -- gmail|simulated [file.wasm]");
/** The name of the key Gmail signs with now, as seen in real emails. */
const GMAIL_SELECTOR = "20260707";
const wasm = readFileSync(process.argv[3] ?? "../target/wasm32v1-none/release/inbux.wasm");
const newKey = () => Keypair.random().secret();
const relayer = Keypair.fromSecret(secret("relayer", newKey));
const issuer = Keypair.fromSecret(secret("test-dollar-issuer", newKey));
const pepper = secret("pepper", () => randomBytes(31).toString("hex"));
const sender = new Sender(RPC, Networks.TESTNET, relayer);
const bank = new Sender(RPC, Networks.TESTNET, issuer);

for (const s of [sender, bank]) {
  await s.server.getAccount(s.keypair.publicKey()).catch(() => s.server.requestAirdrop(s.keypair.publicKey()));
}

// Our own test money. It is not Circle's USDC.
const dollars = new Asset("USDC", issuer.publicKey());
const token = dollars.contractId(Networks.TESTNET);
const setUp = new TransactionBuilder(await sender.server.getAccount(relayer.publicKey()), {
  fee: BASE_FEE,
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(Operation.changeTrust({ asset: dollars }))
  .addOperation(Operation.payment({ asset: dollars, amount: "1000000", destination: relayer.publicKey(), source: issuer.publicKey() }))
  .setTimeout(60)
  .build();
setUp.sign(issuer);
console.log("test dollars   ", (await sender.submit(setUp)).hash);
if (!(await sender.server.getContractWasmByContractId(token).then(() => true, () => false))) {
  await sender.send(Operation.createStellarAssetContract({ asset: dollars })).catch((e) => {
    if (!String(e).includes("ExistingValue")) throw e;
  });
}

console.log("contract code  ", (await sender.send(Operation.uploadContractWasm({ wasm }))).hash);

const prover = new Prover();
await prover.ready;
type Vk = { alpha: string; beta: string; gamma: string; delta: string; ic: string[] };
const verifyingKey = (name: string) => {
  const { ic, ...points } = readJson<Vk>(`keys/${name}.vk.json`);
  const bytes = Object.fromEntries(Object.entries(points).map(([k, v]) => [k, Buffer.from(v, "hex")]));
  return { ...bytes, ic: ic.map((p) => Buffer.from(p, "hex")) };
};
const site = process.env.INBUX_SITE ?? "localhost";
const modulus = kind === "gmail" ? modulusOf(await gmailKey(GMAIL_SELECTOR)) : new SimulatedGmail().modulus;
// Practice accounts recover in two minutes, so that people can see it happen.
const delay = kind === "gmail" ? 7 * 24 * 60 * 60 : 2 * 60;
const setup = {
  admin: relayer.publicKey(),
  token,
  gmail_keys: [modulus],
  pepper: Buffer.from(await prover.commit(pepper), "hex"),
  site: sha256(site),
  delay,
  pay_key: verifyingKey("pay"),
  own_key: verifyingKey("own"),
};
prover.close();

const spec = await contract.Spec.fromWasm(wasm);
const created = await sender.send(
  Operation.createCustomContract({
    address: new Address(relayer.publicKey()),
    wasmHash: sha256(wasm),
    constructorArgs: spec.funcArgsToScVals("__constructor", { setup }),
  }),
);
const id = Address.fromScVal(created.value as any).toString();

// Pay the rent for the contract and its code now, so that no user has to.
const DAYS = 120;
const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: sha256(wasm) as any }));
for (const key of [new Contract(id).getFootprint(), code]) {
  const source = await sender.server.getAccount(relayer.publicKey());
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.extendFootprintTtl({ extendTo: DAYS * 17_280 }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly([key]).build())
    .setTimeout(60)
    .build();
  const valid = await sender.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(valid)) throw new Error("could not work out the rent");
  const paid = await sender.submit(rpc.assembleTransaction(tx, valid).build());
  if (!paid.ok) throw new Error(`could not pay the rent: ${paid.hash}`);
  console.log("rent           ", paid.hash, `${Number(valid.minResourceFee) / 1e7} XLM at most`);
}

const deployment: Deployment = {
  network: "testnet",
  rpc: RPC,
  passphrase: Networks.TESTNET,
  contract: id,
  token,
  site,
  delay,
  note: `Accepts emails signed by ${kind === "gmail" ? "Gmail itself" : "a simulated Gmail key"} only. The dollars are test money made by this project.`,
};
writeJson(`deployments/${site}/${kind}.json`, deployment);
console.log("contract       ", created.hash, "\n", id);
