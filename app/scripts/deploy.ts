/** Puts test dollars and the contract on Stellar's test network. Usage: npm run deploy -- <file.wasm> */
import { Address, Asset, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Sender } from "../src/contract.ts";
import { readJson, secret, sha256, writeJson, type Deployment } from "../src/files.ts";
import { Prover } from "../src/prover.ts";
import { SimulatedGmail } from "./simulated.ts";

const RPC = "https://soroban-testnet.stellar.org";
const wasm = readFileSync(process.argv[2] ?? "../target/wasm32v1-none/release/inbux.wasm");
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
const site = "inbux.app";
const setup = {
  admin: relayer.publicKey(),
  token,
  gmail_keys: [new SimulatedGmail().modulus],
  pepper: Buffer.from(await prover.commit(pepper), "hex"),
  site: sha256(site),
  delay: 7 * 24 * 60 * 60,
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
const deployment: Deployment = {
  network: "testnet",
  rpc: RPC,
  passphrase: Networks.TESTNET,
  contract: Address.fromScVal(created.value as any).toString(),
  token,
  site,
  note: "Accepts emails signed by a simulated Gmail key only. The dollars are test money made by this project.",
};
writeJson("deployments/simulated.json", deployment);
console.log("contract       ", created.hash, "\n", deployment.contract);
