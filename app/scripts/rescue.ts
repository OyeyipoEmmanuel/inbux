/**
 * Reaches your money without Inbux: no server, no website, no passkey. It needs your
 * Gmail, your recovery code and this folder. See `npm run rescue` for the steps.
 *
 * It makes its own approval key, because passkeys stop working if their website is gone.
 * Your account moves to that key by the contract's normal recovery, waiting time included.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { accountCommand, emailArgument, Inbux, Refused, Unconfirmed } from "../src/contract.ts";
import { dollars, parse } from "../src/command.ts";
import { BadMail, readMail, type SignedMail } from "../src/dkim.ts";
import { readJson, ROOT, writeJson, type Deployment } from "../src/files.ts";
import { SoftwareKey } from "../src/key.ts";
import { Prover } from "../src/prover.ts";
import { createPublicKey } from "node:crypto";

const HELP = `Reach your money without Inbux.

  npm run rescue -- start               makes a new key and tells you which email to send
  npm run rescue -- recover <file.eml>  asks the contract to move your account to the new key
  npm run rescue -- finish              completes the move once the waiting time is over
  npm run rescue -- withdraw <file.eml> sends your money to a Stellar address
  npm run rescue -- take-back <number>  returns money that a recipient never collected
  npm run rescue -- status              shows your balance and what is waiting

To get a .eml file: send the email from your Gmail to any address at another inbox you can
open. There, open it, choose "Show original" or "Download message", and save it. The copy
in your own Sent folder does not work, because it has no signature.`;

interface Saved { address: string; code: string; key: string; payer: string }
const FILE = process.env.INBUX_RESCUE ?? ".secrets/rescue.json";
const deployment = readJson<Deployment>(process.env.INBUX_DEPLOYMENT ?? "deployments/useinbux.vercel.app/gmail.json");

class Stop extends Error {}

const REASONS: Record<number, string> = {
  1: "The contract does not know the key Gmail signed this email with.",
  4: "This email is too old. Withdrawals must be sent within an hour of the email, recoveries within a day.",
  5: "This email was already used. Send a new one.",
  7: "There is no account for this address and recovery code.",
  9: "Your account does not use this tool's key yet. Do `recover` and `finish` first.",
  12: "There is not enough money in your account.",
  14: "There is no such gift. It may have been collected already.",
  15: "The recipient has opened an account, so the money is theirs.",
  16: "No recovery is waiting. It may be finished, or your old passkey cancelled it.",
  17: "The waiting time is not over yet.",
};

const load = () => {
  if (!existsSync(join(ROOT, FILE))) throw new Stop("Start with: npm run rescue -- start");
  return readJson<Saved>(FILE);
};

async function start() {
  if (existsSync(join(ROOT, FILE))) {
    const s = load();
    return console.log(`You already have a key. Send an email from ${s.address} with this subject:\n\n  ${accountCommand("recover", new SoftwareKey(s.key).passkey)}`);
  }
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const lines = ask[Symbol.asyncIterator]();
  const question = async (text: string) => {
    process.stdout.write(text);
    return String((await lines.next()).value ?? "").trim();
  };
  const address = (await question("Your Gmail address: ")).toLowerCase();
  const code = (await question("Your recovery code: ")).toLowerCase();
  ask.close();
  if (!/^[0-9a-f]{64}$/.test(code)) throw new Stop("A recovery code has 64 letters and digits.");

  const { prover, inbux, payer } = await connect();
  const { id } = await prover.account(address, code).catch(() => Promise.reject(new Stop("That is not a Gmail address.")));
  if (!(await inbux.read("account", { id: Buffer.from(id, "hex") }))) throw new Stop(REASONS[7]!);
  const key = new SoftwareKey();
  writeJson(FILE, { address, code, key: key.toString(), payer: payer.secret() } satisfies Saved);
  console.log(`
Found your account. A new key is saved in ${FILE}. Keep that file secret.

Now send an email from ${address} with this subject:

  ${accountCommand("recover", key.passkey)}

Then: npm run rescue -- recover <file.eml>`);
}

let prover: Prover | undefined;
/** Fees are paid by a small Stellar account that belongs to this tool. */
async function connect(saved?: Saved) {
  const payer = saved ? Keypair.fromSecret(saved.payer) : Keypair.random();
  prover = new Prover();
  await prover.ready;
  const inbux = await Inbux.connect(deployment, payer);
  const { server } = inbux.sender;
  await server.getAccount(payer.publicKey()).catch(async () => {
    if (deployment.network !== "testnet") throw new Stop(`Send 5 XLM to ${payer.publicKey()} to pay the network's fees, then try again.`);
    await server.requestAirdrop(payer.publicKey());
  });
  return { prover, inbux, payer };
}

/** Reads a saved email, using the Gmail keys that the contract itself trusts. */
async function email(inbux: Inbux, path: string | undefined): Promise<SignedMail> {
  if (!path || !existsSync(path)) throw new Stop("Name the saved email, like: npm run rescue -- recover email.eml");
  const raw = readFileSync(path);
  const { gmail_keys } = await inbux.read("setup", {});
  for (const modulus of gmail_keys as Uint8Array[]) {
    const key = createPublicKey({ key: { kty: "RSA", n: Buffer.from(modulus).toString("base64url"), e: "AQAB" }, format: "jwk" });
    const mail = await readMail(raw, async () => key).catch((e) => (e instanceof BadMail ? undefined : Promise.reject(e)));
    if (mail) return mail;
  }
  // Gmail may have changed its key since the contract was made.
  return readMail(raw);
}

async function run(command: string, argument?: string) {
  const saved = load();
  const key = new SoftwareKey(saved.key);
  const { prover, inbux } = await connect(saved);
  const id = Buffer.from((await prover.account(saved.address, saved.code)).id, "hex");
  const done = (text: string, tx: string) => console.log(`${text}\nhttps://stellar.expert/explorer/${deployment.network}/tx/${tx}`);

  /** The saved email with its proof. The recovery code is the only secret this takes. */
  const proven = async () => {
    const mail = await email(inbux, argument);
    const proof = await prover.prove("own", mail.signed, saved.code);
    if (Buffer.from(proof.public[3]!, "hex").compare(id)) throw new Stop(`This email was not sent from ${saved.address}.`);
    return { mail, subject: Buffer.from(mail.subject.toLowerCase()), email: emailArgument(proof, mail.signature, mail.modulus) };
  };

  if (command === "recover") {
    const { mail, subject, email } = await proven();
    const expected = accountCommand("recover", key.passkey);
    if (mail.subject.toLowerCase() !== expected) throw new Stop(`The subject must be exactly: ${expected}`);
    const { hash } = await inbux.call("recover", { email, subject, passkey: key.passkey });
    const { ready_at } = await inbux.read("recovery", { id });
    done(`Your account moves to the new key on ${new Date(Number(ready_at) * 1000).toLocaleString()}.\nAfter that: npm run rescue -- finish`, hash);
  } else if (command === "finish") {
    const { hash } = await inbux.call("finish_recovery", { id });
    done("Your account now uses this tool's key.", hash);
  } else if (command === "withdraw") {
    const { mail, subject, email } = await proven();
    const wish = parse(mail.subject);
    if (wish?.kind !== "withdraw") throw new Stop('The subject must be like "Send 20 USDC to G…", with a Stellar address that can hold this USDC.');
    const { hash } = await inbux.call("withdraw", { email, subject, approval: key.approve(inbux, "withdraw", mail.digest) });
    done(`Sent ${dollars(wish.units)} to ${wish.to}.`, hash);
  } else if (command === "take-back") {
    if (!/^\d{1,18}$/.test(argument ?? "")) throw new Stop("Name the gift's number.");
    const number = Buffer.alloc(8);
    number.writeBigUInt64BE(BigInt(argument!));
    const { hash } = await inbux.call("take_back", { gift: BigInt(argument!), approval: key.approve(inbux, "take back", number) });
    done("The money is back in your account.", hash);
  } else {
    const [account, recovery] = [await inbux.read("account", { id }), await inbux.read("recovery", { id })];
    console.log(`Balance: ${dollars(account?.balance ?? 0n)}`);
    console.log(account && Buffer.from(account.passkey).equals(key.passkey) ? "This tool's key controls the account." : "This tool's key does not control the account yet.");
    if (recovery) console.log(`A new key takes over on ${new Date(Number(recovery.ready_at) * 1000).toLocaleString()}.`);
  }
}

const [command, argument] = process.argv.slice(2);
try {
  if (command === "start") await start();
  else if (["recover", "finish", "withdraw", "take-back", "status"].includes(command!)) await run(command!, argument);
  else console.log(HELP);
} catch (e) {
  const { message } = e as Error;
  const text =
    e instanceof Refused ? REASONS[e.code!] ?? `Stellar refused this: ${message}`
    : e instanceof Unconfirmed ? `Stellar has not answered yet. Wait a minute, then look at: npm run rescue -- status`
    : /fetch failed|network|timeout|ENOTFOUND/i.test(message) ? "Could not reach Stellar. Check your internet connection and try again. Nothing was lost."
    : message;
  console.error(text);
  process.exitCode = 1;
} finally {
  prover?.close();
}
