/** Turns emails into requests, and approved requests into transactions. */
import { randomBytes } from "node:crypto";
import { dollars, parse } from "./command.ts";
import { emailArgument, Refused, Unconfirmed, type Approval, type Inbux, type Result } from "./contract.ts";
import { BadMail, readMail, type KeyLookup, type SignedMail } from "./dkim.ts";
import { letter, type Letter } from "./letters.ts";
import type { Identity, Prover, Proven } from "./prover.ts";
import type { Request, Store } from "./store.ts";

const HOUR = 60 * 60;
const EMAILS_PER_HOUR = 20;
/** Test dollars for each new account. */
const WELCOME = 50n * 10n ** 7n;

/** Contract errors a person can act on. See contracts/inbux/src/lib.rs. */
const REASONS: Record<number, string> = {
  1: "Gmail signed this email with a key the contract does not know yet.",
  4: "This email is too old. Please send a new one.",
  5: "This email was already used.",
  7: "Open your account first.",
  8: "You already have an account.",
  9: "That passkey does not belong to this account.",
  10: "The approval took too long. Please try again.",
  11: "The approval was for something else. Please try again.",
  12: "There is not enough money in your account.",
  18: "Money cannot be sent to that address.",
};
/**
 * Refusals that no new approval can change. After any other, the request stays open:
 * otherwise a stranger with the link could cancel it by failing to approve it.
 */
const FINAL = new Set([1, 2, 3, 4, 5, 7, 13, 18]);

export class Problem extends Error {}

export interface Options {
  inbux: Inbux;
  prover: Prover;
  store: Store;
  pepper: string;
  /** Where the website is, without a slash at the end. */
  url: string;
  /** The address people write to. */
  address: string;
  send: (letter: Letter) => Promise<unknown>;
  lookup?: KeyLookup;
}

const now = () => Math.floor(Date.now() / 1000);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export class Service {
  private o: Options;
  constructor(options: Options) {
    this.o = options;
  }

  /** Handles one email exactly as it arrived. Says what became of it. */
  async receive(raw: Buffer): Promise<string> {
    const head = raw.subarray(0, 64 * 1024).toString("latin1").split(/\r?\n\r?\n/, 1)[0]!;
    if (/^auto-submitted:(?!\s*no\b)/im.test(head)) return "ignored: automatic email";
    let mail: SignedMail;
    try {
      mail = await readMail(raw, this.o.lookup);
    } catch (e) {
      // The sender may be forged, so an answer could reach the wrong person.
      if (e instanceof BadMail) return `ignored: ${e.message}`;
      throw e;
    }
    if (mail.time < now() - 24 * HOUR) return "ignored: old email";
    const { prover, store, pepper } = this.o;
    let sender: Identity;
    try {
      sender = await prover.identify(mail.from, pepper);
    } catch {
      return "ignored: not a Gmail address";
    }
    if (store.countSince(sender.address, now() - HOUR) >= EMAILS_PER_HOUR) return "ignored: too many emails";

    const command = parse(mail.subject);
    const request: Request = {
      id: randomBytes(16).toString("hex"),
      kind: command?.kind ?? "unknown",
      status: "waiting",
      digest: hex(mail.digest),
      sender: sender.address,
      recipient: command && "to" in command ? command.to : null,
      amount: command && "amount" in command ? command.amount : null,
      units: command && "units" in command ? String(command.units) : null,
      subject: mail.subject,
      message_id: mail.messageId,
      signed: mail.signed,
      signature: mail.signature,
      modulus: mail.modulus,
      time: mail.time,
      proof: null, tx: null, error: null, gift: null, resources: null,
    };
    if (!store.add(request)) return "ignored: seen before";
    try {
      await this.start(request, sender);
    } catch (e) {
      const known = e instanceof Problem || e instanceof Refused;
      if (!known) console.error(e);
      const error = this.explain(e);
      store.update(request.id, { status: "failed", error });
      await this.reply(request, "We could not do that", [error, "No money was moved."]);
      return `failed: ${error}`;
    }
    return `${request.kind}: ${store.request(request.id)!.status}`;
  }

  private async start(r: Request, sender: Identity) {
    const { inbux, prover, store, pepper, url } = this.o;
    const id = Buffer.from(sender.id, "hex");
    if (r.kind === "unknown") {
      throw new Problem('Write the whole request in the subject, like this: Send 20 USDC to name@gmail.com');
    }
    const account = await inbux.read("account", { id });

    if (r.kind === "open" || r.kind === "recover") {
      const passkey = store.passkey(r.subject.slice(-32).toLowerCase());
      if (!passkey) throw new Problem(`Please start at ${url}, so we know your passkey.`);
      if (r.kind === "open" && account) {
        if (!Buffer.from(account.passkey).equals(passkey.passkey)) throw new Problem(REASONS[8]!);
        // Opened before, but we may have missed it: finish the rest.
        store.link(passkey.code, sender.address);
        store.update(r.id, { status: "done" });
        return this.welcome(r, sender);
      }
      if (r.kind === "recover" && !account) throw new Problem(REASONS[7]!);
      store.link(passkey.code, sender.address);
      const proven = await prover.prove("own", Buffer.from(r.signed), sender.code);
      const subject = Buffer.from(r.subject.toLowerCase());
      store.update(r.id, { status: "sending" });
      const result = await inbux.call(r.kind, {
        email: this.email(r, proven), subject, passkey: Buffer.from(passkey.passkey),
      });
      store.update(r.id, { status: "done", tx: result.hash });
      if (r.kind === "open") await this.welcome(r, sender);
      else await this.recovering(r, id);
      return;
    }

    if (r.time < now() - HOUR) throw new Problem(REASONS[4]!);
    if (!account) throw new Problem(`You do not have an account yet. Open one at ${url}.`);
    const units = BigInt(r.units!);
    if (account.balance < units) {
      throw new Problem(`You have ${dollars(account.balance)}, which is less than ${dollars(units)}.`);
    }
    if (r.kind === "pay") {
      const to = await prover.identify(r.recipient!, pepper);
      if (to.address === sender.address) throw new Problem("That is your own address.");
      r.recipient = to.address;
    }
    const proven =
      r.kind === "pay"
        ? await prover.prove("pay", Buffer.from(r.signed), pepper)
        : await prover.prove("own", Buffer.from(r.signed), sender.code);
    store.update(r.id, { proof: JSON.stringify(proven), recipient: r.recipient });
    await this.reply(r, `Send ${dollars(units)} to ${r.recipient}?`,
      ["Approve it with your fingerprint or face. The money does not move until you do.",
        "This request ends one hour after your email. If you did not ask for it, do nothing."],
      { text: "Approve", url: `${url}/approve/${r.id}` });
  }

  private email(r: Request, proven: Proven) {
    return emailArgument(proven, Buffer.from(r.signature), Buffer.from(r.modulus));
  }

  /** The contract call that an approved request makes. */
  callFor(r: Request, approval: Approval, to: Identity | undefined) {
    const email = this.email(r, JSON.parse(r.proof!));
    return r.kind === "pay"
      ? { email, to: Buffer.from(to!.id, "hex"), amount: Buffer.from(r.amount!), approval }
      : { email, subject: Buffer.from(r.subject.toLowerCase()), approval };
  }

  /** What the Approve page needs to show and to sign. */
  view(id: string) {
    const r = this.o.store.request(id);
    if (!r || (r.kind !== "pay" && r.kind !== "withdraw")) return;
    const { passphrase, contract, site } = this.o.inbux.deployment;
    return {
      id, kind: r.kind, status: r.status, from: r.sender, to: r.recipient, amount: dollars(BigInt(r.units!)),
      digest: r.digest, until: r.time + HOUR, tx: r.tx, error: r.error, waiting: r.gift !== null, passphrase, contract, site,
    };
  }

  /** Sends an approved request. The contract decides whether the approval is good. */
  async approve(id: string, approval: Approval) {
    const { inbux, store, prover, pepper } = this.o;
    const r = store.request(id);
    if (!r?.proof) throw new Problem("There is no such request.");
    if (!store.claim(id, "waiting", "sending")) throw new Problem("This request was already handled.");
    try {
      const to = r.kind === "pay" ? await prover.identify(r.recipient!, pepper) : undefined;
      await this.finish(r, await inbux.call(r.kind, this.callFor(r, approval, to)));
    } catch (e) {
      if (e instanceof Unconfirmed) {
        store.update(id, { status: "unconfirmed", tx: e.hash });
        return this.view(id)!;
      }
      if (!(e instanceof Refused)) console.error(e);
      // Nothing was sent, or it was refused: the email itself is still unused.
      const error = this.explain(e);
      store.update(id, { status: e instanceof Refused && FINAL.has(e.code!) ? "failed" : "waiting", error });
      throw new Problem(error);
    }
    return this.view(id)!;
  }

  /** Looks up transactions whose result we did not see. */
  async settle() {
    const { inbux, store } = this.o;
    for (const r of store.inStatus("unconfirmed")) {
      const result = await inbux.sender.result(r.tx!, 2);
      if (result?.ok) await this.finish(r, { ...result, value: inbux.value(r.kind, result) });
      // Its own time limit is one minute, so after two it can no longer happen.
      else if (result || r.time < now() - 2 * HOUR) store.update(r.id, { status: "failed", error: "Stellar refused it." });
    }
  }

  private async finish(r: Request, result: Result) {
    const { store, url } = this.o;
    const gift = result.value === undefined || result.value === null ? null : String(result.value);
    const resources = result.resources ? JSON.stringify(result.resources) : null;
    store.update(r.id, { status: "done", tx: result.hash, error: null, gift, resources });
    const amount = dollars(BigInt(r.units!));
    if (gift && r.kind === "pay") {
      store.addGift({ number: gift, sender: r.sender, recipient: r.recipient!, units: r.units!, status: "waiting" });
    }
    const proof = { text: "See it on Stellar", url: this.explorer(result.hash) };
    await this.reply(r, `${amount} sent to ${r.recipient}`,
      [gift && r.kind === "pay" ? "They do not have an account yet. The money is waiting for them." : "It has arrived."], proof);
    if (r.kind !== "pay") return;
    await this.post(letter({
      to: r.recipient!, subject: `${r.sender} sent you ${amount}`, title: `You have ${amount}`,
      lines: [`${r.sender} sent it to your email address.`,
        gift ? "Open your account to use it. It takes about a minute." : "It is already in your account."],
      button: gift ? { text: "Open your account", url } : proof,
    }));
  }

  private async welcome(r: Request, sender: Identity) {
    const { inbux, store, url, address } = this.o;
    const account = Buffer.from(sender.id, "hex");
    const lines = [];
    for (const g of store.giftsFor(sender.address)) {
      await inbux.call("collect", { gift: BigInt(g.number) });
      store.closeGift(g.number, "collected");
      lines.push(`You received ${dollars(BigInt(g.units))} from ${g.sender}.`);
    }
    if (store.fund(sender.address)) {
      try {
        const from = inbux.sender.keypair.publicKey();
        await inbux.call("deposit", { from, account, amount: WELCOME });
        lines.push(`We added ${dollars(WELCOME)} in test dollars.`);
      } catch (e) {
        console.error(e);
        if (!(e instanceof Unconfirmed)) store.unfund(sender.address);
      }
    }
    await this.reply(r, "Your account is open", [
      ...lines,
      `To pay someone, email ${address} with a subject like: Send 20 USDC to name@gmail.com`,
      `Keep this recovery code. With it you can use your money even if Inbux disappears: ${sender.code}`,
    ], { text: "Open Inbux", url });
  }

  private async recovering(r: Request, id: Buffer) {
    const recovery = await this.o.inbux.read("recovery", { id });
    await this.reply(r, "A new passkey was requested", [
      `It takes over on ${new Date(Number(recovery.ready_at) * 1000).toUTCString()}.`,
      "If this was not you, cancel it with your current passkey before then.",
    ], { text: "Open Inbux", url: this.o.url });
  }

  private explorer(hash: string) {
    return `https://stellar.expert/explorer/${this.o.inbux.deployment.network}/tx/${hash}`;
  }
  private explain(e: unknown): string {
    if (e instanceof Problem) return e.message;
    if (e instanceof Refused) return REASONS[e.code!] ?? "Stellar refused this request.";
    if (e instanceof Unconfirmed) return "Stellar has not confirmed this yet. Please check again in a minute.";
    return "Something went wrong on our side. Please try again.";
  }
  private reply(r: Request, title: string, lines: string[], button?: { text: string; url: string }) {
    const subject = `Re: ${r.subject.slice(0, 200)}`;
    return this.post(letter({ to: r.sender, subject, title, lines, replyTo: r.message_id, ...(button && { button }) }));
  }
  /** A lost email must not undo a payment that happened. */
  private async post(l: Letter) {
    await this.o.send(l).catch((e) => console.error("could not send an email:", e.message));
  }
}
