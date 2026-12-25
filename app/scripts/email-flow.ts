/**
 * The whole email flow on Stellar's test network. Emails arrive as raw text, signed by a
 * stand-in for Gmail; everything after that is the real server.
 */
import { Keypair } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Inbux, type Approval } from "../src/contract.ts";
import { readJson, secret, type Deployment } from "../src/files.ts";
import { site } from "../src/http.ts";
import type { Letter } from "../src/letters.ts";
import { Prover } from "../src/prover.ts";
import { Service } from "../src/service.ts";
import { Store } from "../src/store.ts";
import { SimulatedGmail, SimulatedPhone } from "../src/simulated.ts";

const missing = () => { throw new Error("Run `npm run deploy -- simulated` first"); };
const relayer = Keypair.fromSecret(secret("relayer", missing));
const inbux = await Inbux.connect(readJson<Deployment>("deployments/localhost/simulated.json"), relayer);
const gmail = new SimulatedGmail();
const prover = new Prover();
await prover.ready;
const store = new Store(":memory:");
const letters: Letter[] = [];
const service = new Service({
  inbux, prover, store, pepper: secret("pepper", missing), url: "https://inbux.app", address: "pay@inbux.app",
  send: async (l) => letters.push(l), lookup: gmail.lookup,
});
const world = { service, store, address: "pay@inbux.app", open: true, delay: 0 };
const server = site(undefined, world, "http://localhost").listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}/api/practice`;
const post = async (path: string, body: object) => {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ...((await r.json()) as any), status: r.status };
};

const run = Date.now().toString(36);
const [maria, joanne] = ["maria", "joanne"].map((n) => ({ address: `${n}${run}@gmail.com`, phone: new SimulatedPhone() })) as [Person, Person];
type Person = { address: string; phone: SimulatedPhone };
const started = Date.now();
const step = (text: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s  ${text}`);

let gmailRaw: Buffer | undefined;
/** Sends an email and returns what we answered. */
async function email(from: Person, subject: string, change = (raw: string) => raw) {
  letters.length = 0;
  gmailRaw = Buffer.from(change(gmail.send(`Someone <${from.address}>`, subject).raw.toString()));
  const outcome = await service.receive(gmailRaw);
  step(`${from.address.slice(0, 6)}  "${subject.slice(0, 44)}" -> ${outcome}`);
  return { outcome, letters: [...letters] };
}
const approve = (phone: SimulatedPhone, id: string, digest: string) => {
  const a: Approval = phone.approve(inbux, "pay", Buffer.from(digest, "hex"));
  const text = (b: Buffer) => b.toString("base64url");
  return post(`/requests/${id}/approve`, {
    authenticatorData: text(a.authenticator_data), clientData: text(a.client_data), signature: text(a.signature), expires: Number(a.expires),
  });
};
const balance = async (p: Person) => {
  const { id } = await prover.identify(p.address, secret("pepper", missing));
  return Number((await inbux.read("account", { id: Buffer.from(id, "hex") }))?.balance ?? -1n) / 1e7;
};

try {
  assert.equal((await email(maria, `Send 20 USDC to ${joanne.address}`)).outcome.slice(0, 6), "failed");
  const { open } = await post("/passkeys", { passkey: maria.phone.passkey.toString("base64url"), credential: "bWFyaWE" });
  const opened = await email(maria, open);
  assert.equal(opened.outcome, "open: done");
  assert.match(opened.letters[0]!.text, /\$50 in test dollars/);

  const forged = await email(maria, "Send 5 USDC to a@gmail.com", (raw) => raw.replace("Send 5 ", "Send 50 "));
  assert.equal(forged.letters.length, 0, "forged emails get no answer");
  assert.match((await email(maria, "Send 500 USDC to a@gmail.com")).outcome, /less than \$500/);
  assert.match((await email(maria, "hello")).letters[0]!.text, /Send 20 USDC to/);

  const asked = await email(maria, `Send 20 USDC to ${joanne.address}`);
  assert.equal(asked.outcome, "pay: waiting");
  const id = /approve\/([0-9a-f]{32})/.exec(asked.letters[0]!.text)![1]!;
  const view = (await (await fetch(`${base}/requests/${id}`)).json()) as any;
  assert.deepEqual([view.amount, view.to, view.status], ["$20", joanne.address, "waiting"]);

  letters.length = 0;
  const stolen = await approve(new SimulatedPhone(), id, view.digest);
  step(`thief's fingerprint -> ${stolen.status} ${stolen.error}`);
  assert.deepEqual([stolen.status, stolen.error], [400, "That passkey does not belong to this account."]);
  assert.equal(await balance(maria), 50);

  // Two taps at once must pay once.
  const taps = await Promise.all([approve(maria.phone, id, view.digest), approve(maria.phone, id, view.digest)]);
  step(`Maria approves twice at once -> ${taps.map((t) => t.status)}`);
  assert.deepEqual(taps.map((t) => t.status).sort(), [200, 400]);
  assert.deepEqual(letters.map((l) => [l.to, l.subject.includes("$20") || l.html.includes("$20")]), [[maria.address, true], [joanne.address, true]]);
  step(`https://stellar.expert/explorer/testnet/tx/${taps.find((t) => t.tx)!.tx}`);

  const replay = await service.receive(gmailRaw!);
  assert.equal(replay, "ignored: seen before");

  const link = await post("/passkeys", { passkey: joanne.phone.passkey.toString("base64url"), credential: "am9hbm5l" });
  const joined = await email(joanne, link.open);
  assert.match(joined.letters[0]!.text, /You received \$20 from maria/);
  assert.deepEqual([await balance(maria), await balance(joanne)], [30, 70]);
  step("balances: Maria $30, Joanne $70 ($20 from Maria and $50 test dollars)");
  console.log("everything worked");
} finally {
  server.close();
  prover.close();
}
