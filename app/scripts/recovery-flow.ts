/**
 * Lost phones and a lost server, on Stellar's test network. Emails are signed by a
 * stand-in for Gmail. The rescue tool runs as its own program and never talks to the server.
 */
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { accountCommand, Inbux } from "../src/contract.ts";
import { readJson, ROOT, secret, type Deployment } from "../src/files.ts";
import type { Letter } from "../src/letters.ts";
import { Prover } from "../src/prover.ts";
import { Service } from "../src/service.ts";
import { SimulatedGmail, SimulatedPhone } from "../src/simulated.ts";
import { Store } from "../src/store.ts";

const DEPLOYMENT = "deployments/localhost/simulated.json";
const missing = () => { throw new Error("Run `npm run deploy -- simulated` first"); };
const relayer = Keypair.fromSecret(secret("relayer", missing));
const pepper = secret("pepper", missing);
const inbux = await Inbux.connect(readJson<Deployment>(DEPLOYMENT), relayer);
const gmail = new SimulatedGmail();
const prover = new Prover();
await prover.ready;
const store = new Store(":memory:");
const letters: Letter[] = [];
const service = new Service({
  inbux, prover, store, pepper, url: "https://inbux.app", address: "pay@inbux.app", send: async (l) => letters.push(l), lookup: gmail.lookup,
});

const started = Date.now();
const step = (text: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s  ${text}`);
const run = Date.now().toString(36);
interface Person { address: string; phone: SimulatedPhone }
const person = (name: string): Person => ({ address: `${name}${run}@gmail.com`, phone: new SimulatedPhone() });
const email = (from: string, subject: string) => gmail.send(`Someone <${from}>`, subject).raw;
const register = (phone: SimulatedPhone, kind: "open" | "recover") => {
  const code = accountCommand(kind, phone.passkey);
  store.addPasskey(code.slice(-32), phone.passkey, code.slice(-32));
  return code;
};
const open = async (p: Person) => assert.equal(await service.receive(email(p.address, register(p.phone, "open"))), "open: done");

const folder = mkdtempSync(join(tmpdir(), "rescue-"));
const file = join(folder, "rescue.json");
/** Runs the rescue tool like a person would. */
const rescue = (args: string[], input = "") =>
  new Promise<{ code: number | null; text: string }>((resolve) => {
    const env = { ...process.env, INBUX_DEPLOYMENT: DEPLOYMENT, INBUX_RESCUE: relative(ROOT, file) };
    const p = spawn(process.execPath, [join(ROOT, "app/scripts/rescue.ts"), ...args], { env });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.stderr.on("data", (d) => (text += d));
    p.on("close", (code) => resolve({ code, text }));
    p.stdin.end(input);
  });
const save = (name: string, raw: Buffer) => {
  const path = join(folder, name);
  writeFileSync(path, raw);
  return path;
};

try {
  const [maria, joanne] = [person("maria"), person("joanne")];
  await open(maria);
  await open(joanne);
  step("Maria and Joanne have accounts with $50");

  // Someone else in Maria's Gmail tries to replace her passkey.
  const thief = new SimulatedPhone();
  assert.equal(await service.receive(email(maria.address, register(thief, "recover"))), "recover: done");
  assert.match(letters.at(-1)!.text, /If this was not you/);
  assert.ok((await service.account(maria.address)).replacedAt);
  assert.equal(await service.controls(maria.address, thief.passkey), false);
  const { passkey } = await service.cancelView(maria.address);
  await assert.rejects(service.cancelRecovery(maria.address, thief.approve(inbux, "cancel recovery", Buffer.from(passkey, "hex"))), /does not belong/);
  await service.cancelRecovery(maria.address, maria.phone.approve(inbux, "cancel recovery", Buffer.from(passkey, "hex")));
  assert.equal((await service.account(maria.address)).replacedAt, null);
  step("a thief asked for Maria's account, and Maria cancelled it");

  // Joanne lost her phone and uses the website.
  const newPhone = new SimulatedPhone();
  assert.equal(await service.receive(email(joanne.address, register(newPhone, "recover"))), "recover: done");
  step("Joanne asked for a new passkey");

  // Maria pays someone who never opens an account.
  await service.receive(email(maria.address, `Send 5 USDC to nobody${run}@gmail.com`));
  const id = /approve\/([0-9a-f]{32})/.exec(letters.at(-1)!.text)![1]!;
  await service.approve(id, maria.phone.approve(inbux, "pay", Buffer.from(service.view(id)!.digest, "hex")));
  const gift = store.request(id)!.gift!;
  step("Maria sent $5 to someone without an account");

  // From here Maria has no phone and no server, only her Gmail and her recovery code.
  const { recoveryCode } = await service.account(maria.address);
  const wrong = await rescue(["start"], `${maria.address}\n${"1".repeat(64)}\n`);
  assert.match(wrong.text, /no account for this address and recovery code/);
  const begun = await rescue(["start"], `${maria.address}\n${recoveryCode}\n`);
  const subject = /recover account [0-9a-f]{32}/.exec(begun.text)?.[0];
  assert.ok(subject, begun.text);
  step("tool: wrong code refused, right code found the account");

  const other = await rescue(["recover", save("other.eml", email(joanne.address, subject))]);
  assert.match(other.text, /was not sent from|not a Gmail|secret/i);
  assert.equal(other.code, 1);
  const forged = email(joanne.address, subject).toString().replace(joanne.address, maria.address);
  assert.equal((await rescue(["recover", save("forged.eml", Buffer.from(forged))])).code, 1);
  const recovered = await rescue(["recover", save("recover.eml", email(maria.address, subject))]);
  assert.match(recovered.text, /Your account moves to the new key/);
  assert.match((await rescue(["finish"])).text, /waiting time is not over/);
  step("tool: other people's and forged emails refused, Maria's accepted, finishing early refused");

  const { ready_at } = await inbux.read("recovery", { id: Buffer.from((await prover.identify(maria.address, pepper)).id, "hex") });
  await new Promise((r) => setTimeout(r, Number(ready_at) * 1000 + 8000 - Date.now()));
  await service.settle();
  assert.equal(await service.controls(joanne.address, newPhone.passkey), true);
  assert.equal(await service.controls(joanne.address, joanne.phone.passkey), false);
  assert.match(letters.at(-1)!.subject, /new passkey is ready/);
  step("two minutes later: Joanne's new passkey took over by itself");

  const finished = await rescue(["finish"]);
  assert.match(finished.text, /now uses this tool's key/, finished.text);
  assert.match((await rescue(["take-back", gift])).text, /back in your account/);
  const wallet = Keypair.random();
  const { server } = inbux.sender;
  await server.requestAirdrop(wallet.publicKey());
  const issuer = Keypair.fromSecret(secret("test-dollar-issuer", missing)).publicKey();
  const trust = new TransactionBuilder(await server.getAccount(wallet.publicKey()), { fee: BASE_FEE, networkPassphrase: inbux.deployment.passphrase })
    .addOperation(Operation.changeTrust({ asset: new Asset("USDC", issuer) })).setTimeout(60).build();
  trust.sign(wallet);
  const sent = await server.sendTransaction(trust);
  assert.equal((await server.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 500 })).status, "SUCCESS");
  const withdrawn = await rescue(["withdraw", save("withdraw.eml", email(maria.address, `Send 50 USDC to ${wallet.publicKey()}`))]);
  assert.match(withdrawn.text, /Sent \$50 to G/, withdrawn.text);
  step(`tool: money taken back, then all $50 sent to her own wallet\n      ${withdrawn.text.split("\n")[1]}`);
  assert.match((await rescue(["status"])).text, /Balance: \$0[\s\S]*key controls the account/);
  const balances = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${wallet.publicKey()}`)).json() as any;
  assert.equal(balances.balances.find((b: any) => b.asset_code === "USDC").balance, "50.0000000");
  console.log("everything worked");
} finally {
  prover.close();
  rmSync(folder, { recursive: true });
}
