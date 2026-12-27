/** Maria pays Joanne $20 on Stellar's test network, with a simulated Gmail and phones. */
import { Keypair } from "@stellar/stellar-sdk";
import { accountCommand, emailArgument, Inbux, type Result } from "../src/contract.ts";
import { readJson, secret, writeJson, type Deployment } from "../src/files.ts";
import { Prover } from "../src/prover.ts";
import { SimulatedGmail, SimulatedPhone } from "../src/simulated.ts";

const DOLLAR = 10_000_000n;
const missing = () => { throw new Error("Run `npm start` in the main folder first"); };
const relayer = Keypair.fromSecret(secret("relayer", missing));
const pepper = secret("pepper", missing);
const inbux = await Inbux.connect(readJson<Deployment>("deployments/localhost/simulated.json"), relayer);
const gmail = new SimulatedGmail();
const prover = new Prover();
await prover.ready;

const steps: { step: string; ok: boolean; transaction: string }[] = [];
const record = (step: string, result: Result, expected = true) => {
  if (result.ok !== expected) throw new Error(`${step}: unexpected result, ${result.hash}`);
  steps.push({ step, ok: result.ok, transaction: `https://stellar.expert/explorer/testnet/tx/${result.hash}` });
  console.log(result.ok ? "done   " : "REFUSED", step, "\n       ", steps.at(-1)!.transaction);
};

// New addresses each time, so the script can run again.
const run = Date.now().toString(36);
const person = async (name: string) => {
  const address = `${name}.${run}@gmail.com`;
  return { address, from: `${name} <${address}>`, phone: new SimulatedPhone(), account: await prover.identify(address, pepper) };
};
type Person = Awaited<ReturnType<typeof person>>;
const [maria, joanne] = [await person("maria"), await person("joanne")];
const idOf = (p: Person) => Buffer.from(p.account.id, "hex");
const balance = async (p: Person) => {
  const account = await inbux.read("account", { id: idOf(p) });
  return account ? `$${Number(account.balance) / Number(DOLLAR)}` : "no account";
};

const open = async (p: Person) => {
  const subject = accountCommand("open", p.phone.passkey);
  const mail = gmail.send(p.from, subject);
  const email = emailArgument(await prover.prove("own", mail.signed, p.account.code), mail.signature, gmail.modulus);
  return inbux.call("open", { email, subject: Buffer.from(subject), passkey: p.phone.passkey });
};

record("Maria opens her account", await open(maria));
record("Maria adds $50", await inbux.call("deposit", { from: relayer.publicKey(), account: idOf(maria), amount: 50n * DOLLAR }));

const started = Date.now();
const mail = gmail.send(maria.from, `Send 20 USDC to ${joanne.address}`);
const proven = await prover.prove("pay", mail.signed, pepper);
console.log(`        private proof made in ${((Date.now() - started) / 1000).toFixed(1)}s`);
const payment = {
  email: emailArgument(proven, mail.signature, gmail.modulus),
  to: idOf(joanne),
  amount: Buffer.from("20"),
  approval: maria.phone.approve(inbux, "pay", mail.digest),
};
const resources = await inbux.resources("pay", payment);
record("We change $20 to $2000", await inbux.cheat("pay", { ...payment, amount: Buffer.from("2000") }, resources), false);
const thief = new SimulatedPhone();
record("A thief in Maria's Gmail uses their own fingerprint",
  await inbux.cheat("pay", { ...payment, approval: thief.approve(inbux, "pay", mail.digest) }, resources), false);

const sending = Date.now();
const paid = await inbux.call("pay", payment);
record("Maria pays Joanne $20", paid);
console.log(`        on Stellar in ${((Date.now() - sending) / 1000).toFixed(1)}s`);
const gift = paid.value;
console.log(`        Maria ${await balance(maria)}, Joanne ${await balance(joanne)}, gift number ${gift}`);

record("Joanne opens her account", await open(joanne));
record("Joanne receives the $20", await inbux.call("collect", { gift }));
console.log(`        Maria ${await balance(maria)}, Joanne ${await balance(joanne)}`);

writeJson("deployments/first-payment.json", { contract: inbux.deployment.contract, simulated: "Gmail and both phones", steps });
prover.close();
