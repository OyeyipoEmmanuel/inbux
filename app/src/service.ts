/** Turns emails into requests, and approved requests into transactions. */
import { randomBytes } from "node:crypto";
import { dollars, parse } from "./command.ts";
import { emailArgument, Refused, Unconfirmed, type Approval, type Inbux, type Result } from "./contract.ts";
import { BadMail, mailboxOf, readMail, type KeyLookup, type SignedMail } from "./dkim.ts";
import { letter, type Letter } from "./letters.ts";
import type { Identity, Prover, Proven } from "./prover.ts";
import { saysDone, typed } from "./body.ts";
import { STAGE, type Deal, type Gift, type Request, type Store } from "./store.ts";

const HOUR = 60 * 60;
/** As in the contract. */
const LONGEST_DEAL = 90 * 24 * HOUR;
const EMAILS_PER_HOUR = 20;
const EMAILS_PER_DAY = 60;
/** With more emails than this in line, a new one would wait for minutes. */
const LONGEST_LINE = 6;
/** Test dollars for each new account, and for each press of "Add money". */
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
  16: "There is nothing to cancel.",
  13: "That amount is not possible.",
  14: "That money is not waiting any more.",
  15: "They have opened their account, so the money is theirs now.",
  12: "There is not enough money in your account.",
  18: "Money cannot be sent to that address.",
  20: "There is no such deal.",
  21: "That email is not a reply to the one that made the deal.",
  22: "That email is not from the person the money is held for.",
  23: "This deal has already moved on.",
  24: "Please pick another deadline.",
};
/**
 * Refusals that no new approval can change. After any other, the request stays open:
 * otherwise a stranger with the link could cancel it by failing to approve it.
 */
const FINAL = new Set([1, 2, 3, 4, 5, 7, 13, 18, 21]);

/** Why a changed copy of a payment is refused. */
const CHEAT_REASONS: Record<number, string> = {
  2: "The email does not match Gmail's signature.",
  3: "The email says something else. The contract compared it with what Gmail signed.",
  4: "The email is too old.",
  5: "This email was already used. Each one works once.",
};
export type Step = "release" | "object" | "refund" | "more_time";
/** "5 Jan 2027, 19:00 (Lagos time)" */
export function date(seconds: number, zone = "UTC") {
  const text = new Date(seconds * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: zone });
  const place = zone.split("/").at(-1)!.replaceAll("_", " ");
  return zone.includes("/") && !zone.startsWith("Etc/") ? `${text} (${place} time)` : `${text} (${zone.replace("Etc/", "")})`;
}

export type DealCheat = "stranger" | "elsewhere";
export type Cheat = "amount" | "recipient" | "again";

const packApproval = (a: Approval) =>
  JSON.stringify([hex(a.authenticator_data), hex(a.client_data), hex(a.signature), String(a.expires)]);
/** The same subject keeps an answer in the thread of the email. */
const answer = (r: Request) => `Re: ${r.subject.slice(0, 200)}`;
const unpackApproval = (text: string): Approval => {
  const [data, client, signature, expires] = JSON.parse(text);
  const bytes = (s: string) => Buffer.from(s, "hex");
  return { authenticator_data: bytes(data), client_data: bytes(client), signature: bytes(signature), expires: BigInt(expires) };
};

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
  /** How long people usually give a deal, in seconds. They can pick another deadline. */
  deadline?: number;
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
    const request = await this.accept(raw);
    return typeof request === "string" ? request : this.handle(request);
  }

  /**
   * Checks and remembers an email. Quick, so its owner sees at once that it arrived,
   * however many proofs are being made. Or says why it is ignored.
   */
  async accept(raw: Buffer): Promise<Request | string> {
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
    const { store } = this.o;
    const sender = mailboxOf(mail.from);
    if (!sender) return "ignored: not a Gmail address";
    const many = store.countSince(sender, now() - HOUR) >= EMAILS_PER_HOUR || store.countSince(sender, now() - 24 * HOUR) >= EMAILS_PER_DAY;
    if (many) return "ignored: too many emails, please wait an hour";

    const command = parse(mail.subject);
    let deal: Deal | undefined;
    if (!command && store.aboutDeal(mail.references)) {
      // People talk in this conversation. Only a few words in it are meant for us.
      deal = store.dealIn(mail.references);
      if (!deal || sender !== deal.recipient) return "ignored: conversation";
      if (!mail.whole) return "ignored: the text is not what Gmail signed";
      if (!saysDone(typed(raw))) {
        if (deal.stage === STAGE.working && store.hint(deal.id)) await this.hint(deal, mail.messageId);
        return "ignored: conversation";
      }
    }
    const request: Request = {
      id: randomBytes(16).toString("hex"),
      kind: deal ? "reply" : command?.kind ?? "unknown",
      status: "waiting",
      digest: hex(mail.digest),
      sender,
      recipient: command && "to" in command ? command.to : null,
      amount: command && "amount" in command ? command.amount : null,
      units: command && "units" in command ? String(command.units) : null,
      subject: mail.subject,
      message_id: mail.messageId,
      signed: mail.signed,
      signature: mail.signature,
      modulus: mail.modulus,
      time: mail.time,
      times: JSON.stringify({ signed: mail.time * 1000, checked: Date.now() }),
      proof: null, tx: null, error: null, gift: null, approval: null, resources: null, deal: deal?.id ?? null,
    };
    return store.add(request) ? request : "ignored: seen before";
  }

  private expected = 0;
  /** Somebody is looking at a page that waits for their email. */
  expect() {
    this.expected = Date.now() + 3 * 60_000;
  }
  get expecting() {
    return Date.now() < this.expected;
  }

  /** Whether a new email would be read soon. */
  get busy() {
    return this.o.prover.queue >= LONGEST_LINE;
  }

  /** Does what an accepted email asks for. */
  async handle(request: Request): Promise<string> {
    const { prover, store, pepper } = this.o;
    try {
      await this.start(request, await prover.identify(request.sender, pepper));
    } catch (e) {
      const known = e instanceof Problem || e instanceof Refused;
      if (!known) console.error(e);
      const error = this.explain(e);
      store.update(request.id, { status: "failed", error });
      await this.reply(request, "We could not do that", [error, ...(request.kind === "reply" ? [] : ["No money was moved."])]);
      return `failed: ${error}`;
    }
    return `${request.kind}: ${store.request(request.id)!.status}`;
  }

  private async start(r: Request, sender: Identity) {
    const { inbux, prover, store, pepper, url } = this.o;
    const id = Buffer.from(sender.id, "hex");
    if (r.kind === "unknown") {
      throw new Problem('Write the whole request in the subject, like this: Send $20 to name@gmail.com');
    }
    const account = await inbux.read("account", { id });
    if (r.kind === "reply") return this.deliver(r, sender, !!account);

    if (r.kind === "open" || r.kind === "recover") {
      const passkey = store.passkey(r.subject.slice(-32).toLowerCase());
      if (!passkey) throw new Problem(`Please start at ${url}, so we know your passkey.`);
      if (r.kind === "open" && account) {
        if (!Buffer.from(account.passkey).equals(passkey.passkey)) throw new Problem(REASONS[8]!);
        // Opened before, but we may have missed it: finish the rest.
        store.link(passkey.code, sender.address);
        await this.welcome(r, sender);
        return store.update(r.id, { status: "done" });
      }
      if (r.kind === "recover" && !account) throw new Problem(REASONS[7]!);
      if (r.kind === "recover") {
        // Asked before, but we may have missed it.
        const asked = await inbux.read("recovery", { id });
        if (asked && Buffer.from(asked.passkey).equals(passkey.passkey)) {
          await this.recovering(r, id, passkey.code);
          return store.update(r.id, { status: "done" });
        }
      }
      const proven = await prover.prove("own", Buffer.from(r.signed), sender.code);
      const subject = Buffer.from(r.subject.toLowerCase());
      store.update(r.id, { status: "sending" });
      const result = await inbux.call(r.kind, {
        email: this.email(r, proven), subject, passkey: Buffer.from(passkey.passkey),
      });
      if (r.kind === "open") {
        store.link(passkey.code, sender.address);
        await this.welcome(r, sender);
      } else await this.recovering(r, id, passkey.code);
      store.update(r.id, { status: "done", tx: result.hash });
      return;
    }

    if (r.time < now() - HOUR) throw new Problem(REASONS[4]!);
    if (!account) throw new Problem(`You do not have an account yet. Open one at ${url}.`);
    const units = BigInt(r.units!);
    if (account.balance < units) {
      throw new Problem(`You have ${dollars(account.balance)}, which is less than ${dollars(units)}.`);
    }
    if (r.kind === "pay" || r.kind === "hold") {
      const to = await prover.identify(r.recipient!, pepper);
      if (to.address === sender.address) throw new Problem("That is your own address.");
      r.recipient = to.address;
    }
    const proven =
      r.kind !== "withdraw"
        ? await prover.prove("pay", Buffer.from(r.signed), pepper)
        : await prover.prove("own", Buffer.from(r.signed), sender.code);
    store.update(r.id, { proof: JSON.stringify(proven), recipient: r.recipient });
    store.mark(r.id, "proven");
    if (r.kind === "hold") {
      const planned = store.planned(r.sender, r.subject);
      await this.reply(r, `Hold ${dollars(units)} for ${r.recipient}?`,
        [`${planned ? `They have until ${this.date(planned, r.sender)} to deliver. Approve it` : "Pick a deadline and approve it"} with your fingerprint or face. The money is locked on Stellar, and they are paid once the work is done.`,
          "This request ends one hour after your email. If you did not ask for it, do nothing."],
        { text: "Approve", url: `${url}/approve/${r.id}` });
      return;
    }
    await this.reply(r, `Send ${dollars(units)} to ${r.recipient}?`,
      ["Approve it with your fingerprint or face. The money does not move until you do.",
        "This request ends one hour after your email. If you did not ask for it, do nothing."],
      { text: "Approve", url: `${url}/approve/${r.id}` });
  }

  /** A time as the clock of the first of these people shows it. We may not know where someone new lives. */
  private date(seconds: number, ...people: string[]) {
    return date(seconds, people.map((p) => this.o.store.zoneOf(p)).find((zone) => zone));
  }
  /** The payer picked this deadline while writing the email. The approval still decides. */
  plan(sender: string, subject: unknown, until: unknown) {
    if (typeof subject !== "string" || parse(subject)?.kind !== "hold" || subject.length > 200) throw new Problem("That is not a deal.");
    if (!Number.isInteger(until) || (until as number) <= now() || (until as number) > now() + LONGEST_DEAL) throw new Problem(REASONS[24]!);
    this.o.store.plan(sender, subject, until as number);
    return {};
  }

  private email(r: Request, proven: Proven) {
    return emailArgument(proven, Buffer.from(r.signature), Buffer.from(r.modulus));
  }

  /** The contract call that an approved request makes. */
  callFor(r: Request, approval: Approval, to: Identity | undefined, time = 0) {
    const email = this.email(r, JSON.parse(r.proof!));
    if (r.kind === "hold") {
      const thread = Buffer.from(r.message_id.toLowerCase());
      return { email, to: Buffer.from(to!.id, "hex"), amount: Buffer.from(r.amount!), thread, time: BigInt(time), approval };
    }
    return r.kind === "pay"
      ? { email, to: Buffer.from(to!.id, "hex"), amount: Buffer.from(r.amount!), approval }
      : { email, subject: Buffer.from(r.subject.toLowerCase()), approval };
  }

  /** What the payment page shows, and what the passkey needs to sign. */
  view(id: string, reader?: string) {
    const { store } = this.o;
    const r = store.request(id);
    if (!r?.units || !["pay", "withdraw", "hold"].includes(r.kind)) return;
    const { passphrase, contract, site } = this.o.inbux.deployment;
    return {
      id, kind: r.kind, terms: this.terms(r.subject), status: r.status, mine: r.sender === reader, from: r.sender, to: r.recipient, amount: dollars(BigInt(r.units!)),
      digest: r.digest, until: r.time + HOUR, now: now(), tx: r.tx, error: r.error, times: JSON.parse(r.times),
      ready: r.proof !== null, waiting: r.gift !== null && store.gift(r.gift)?.status === "waiting",
      deadline: r.kind === "hold" ? store.planned(r.sender, r.subject) : null,
      // Whoever got the money may see this page too, and has no use for them.
      credentials: r.status === "waiting" ? store.credentialsOf(r.sender) : [], passphrase, contract, site,
    };
  }

  /** Sends an approved request. The contract decides whether the approval is good. */
  async approve(id: string, approval: Approval, time?: unknown) {
    const { inbux, store, prover, pepper } = this.o;
    const r = store.request(id);
    if (!r?.proof) throw new Problem("There is no such request.");
    if (r.kind === "hold" && !(Number.isInteger(time) && (time as number) > 0 && (time as number) <= LONGEST_DEAL)) throw new Problem(REASONS[24]!);
    if (!store.claim(id, "waiting", "sending")) throw new Problem("This request was already handled.");
    store.update(id, { error: null });
    store.mark(id, "approved");
    try {
      const to = r.kind !== "withdraw" ? await prover.identify(r.recipient!, pepper) : undefined;
      const sent = await inbux.call(r.kind, this.callFor(r, approval, to, time as number), (tx) => store.update(id, { tx }));
      store.update(id, { approval: packApproval(approval) });
      await this.finish(r, sent);
    } catch (e) {
      if (e instanceof Unconfirmed) {
        store.update(id, { status: "unconfirmed", tx: e.hash });
        return this.view(id)!;
      }
      if (!(e instanceof Refused)) console.error(e);
      // Nothing was sent, or it was refused: the email itself is still unused.
      const error = this.explain(e);
      store.update(id, { status: e instanceof Refused && FINAL.has(e.code!) ? "failed" : "waiting", error, tx: null });
      throw new Problem(error);
    }
    return this.view(id)!;
  }

  /** After a restart: picks up what was interrupted. */
  async resume() {
    const { store } = this.o;
    const unproven = store.unproven(now() - HOUR);
    for (const r of store.inStatus("sending")) {
      if (["pay", "withdraw", "hold"].includes(r.kind)) store.update(r.id, { status: r.tx ? "unconfirmed" : "waiting" });
    }
    for (const r of unproven) await this.handle(r);
  }

  private settling = false;
  /** Runs now and then: finishes what had to wait. */
  async settle() {
    if (this.settling) return;
    this.settling = true;
    try {
      await this.settlePayments();
      await this.settleRecoveries();
      await this.settleGifts();
      await this.settleDeals();
    } finally {
      this.settling = false;
    }
  }

  /** Lets new passkeys take over once their waiting time has passed. Anyone could do this. */
  private async settleRecoveries() {
    const { inbux, prover, store, pepper, url } = this.o;
    for (const { address, code } of store.dueRecoveries(now() - 5)) {
      const id = Buffer.from((await prover.identify(address, pepper)).id, "hex");
      const passkey = Buffer.from(store.passkey(code)!.passkey);
      const waiting = await inbux.read("recovery", { id });
      if (waiting && Buffer.from(waiting.passkey).equals(passkey)) await inbux.call("finish_recovery", { id });
      // It may also have been cancelled, or finished without us.
      if (await this.controls(address, passkey)) {
        store.replacePasskeys(code, address);
        await this.post(letter({
          to: address, subject: "Your new passkey is ready", title: "Your new passkey is ready",
          lines: ["It now approves your payments. The old one no longer works."], button: { text: "See my account", url: `${url}/account` },
        }));
      }
      store.endRecovery(address);
    }
  }

  /** Hands over money whose recipient opened an account while it was being sent. */
  private async settleGifts() {
    for (const g of this.o.store.giftsToCollect()) await this.collect(g);
  }
  /** True if the recipient has the money now. */
  private async collect(g: Gift): Promise<boolean> {
    const { inbux, store } = this.o;
    try {
      await inbux.call("collect", { gift: BigInt(g.number) });
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      // Taken back, or handed over without us. Anything else is tried again later.
      if (e instanceof Refused && e.code === 14) store.closeGift(g.number, "collected");
      return false;
    }
    store.closeGift(g.number, "collected");
    return true;
  }

  /** Looks up transactions whose result we did not see. */
  private async settlePayments() {
    const { inbux, store } = this.o;
    for (const r of store.inStatus("unconfirmed")) {
      const result = await inbux.sender.result(r.tx!, 2);
      if (result?.ok) await this.finish(r, { ...result, value: inbux.value(r.kind, result) });
      else if (result) store.update(r.id, { status: "failed", error: "Stellar refused it." });
      else if (await inbux.sender.lost(r.tx!, JSON.parse(r.times).approved / 1000)) {
        // The email is still unused, so the owner can approve it once more.
        store.update(r.id, { status: "waiting", tx: null, error: "Stellar was too busy to take it. Please approve it again." });
      }
    }
  }

  private async finish(r: Request, result: Result) {
    const { store, url } = this.o;
    if (r.kind === "hold") return this.held(r, result);
    const gift = result.value === undefined || result.value === null ? null : String(result.value);
    const resources = result.resources ? JSON.stringify(result.resources) : null;
    store.update(r.id, { status: "done", tx: result.hash, error: null, gift, resources });
    store.mark(r.id, "settled");
    const amount = dollars(BigInt(r.units!));
    if (gift && r.kind === "pay") {
      store.addGift({ number: gift, sender: r.sender, recipient: r.recipient!, units: r.units!, status: "waiting" });
    }
    const proof = { text: "See the payment", url: `${url}/pay/${r.id}` };
    await this.reply(r, `${amount} sent to ${r.recipient}`,
      [gift && r.kind === "pay" ? "They do not have an account yet. The money is waiting for them." : "It has arrived."], proof);
    if (r.kind !== "pay") return;
    // Out of nowhere, this reads like a scam to a spam filter. As an answer to the email
    // that opened the account it does not, so those who have one get it there.
    const opening = store.opening(r.recipient!);
    await this.post(letter({
      to: r.recipient!, title: `You have ${amount}`,
      ...(opening ? { subject: answer(opening), replyTo: opening.message_id } : { subject: `${r.sender} sent you ${amount}` }),
      lines: [`${r.sender} sent it to your email address.`,
        gift ? "Open your account to use it. It takes about a minute." : "It is already in your account."],
      button: gift ? { text: "Open your account", url } : { text: "See your account", url: `${url}/account` },
      plain: true,
    }));
  }

  /** Sends a changed copy of a finished payment to Stellar, to show that it is refused. */
  async cheat(id: string, how: Cheat) {
    const { inbux, store, prover, pepper } = this.o;
    const r = store.request(id);
    if (r?.kind !== "pay" || r.status !== "done" || !r.resources || !r.approval) {
      throw new Problem("You can try this once the payment is done.");
    }
    if (r.time < now() - HOUR + 60) throw new Problem("This email is over an hour old, so Stellar refuses it anyway. Try with a new payment.");
    const honest = this.callFor(r, unpackApproval(r.approval), await prover.identify(r.recipient!, pepper));
    const more = String(BigInt(r.units!) / 10n ** 7n * 100n || 2000n);
    const thief = "thief@gmail.com";
    const changed = {
      amount: { ...honest, amount: Buffer.from(more) },
      recipient: { ...honest, to: Buffer.from((await prover.identify(thief, pepper)).id, "hex") },
      again: honest,
    }[how];
    // A dry run names the reason. Then the real thing goes on the record.
    const code = await inbux.resources("pay", changed).then(() => undefined, (e) => (e instanceof Refused ? e.code : undefined));
    const { ok, hash } = await inbux.cheat("pay", changed, JSON.parse(r.resources));
    return {
      how, refused: !ok, tx: hash,
      changed: { amount: how === "amount" ? dollars(BigInt(more) * 10n ** 7n) : null, to: how === "recipient" ? thief : null },
      reason: ok ? "Stellar accepted it. That should never happen." : CHEAT_REASONS[code!] ?? "Stellar refused it.",
    };
  }

  /** What changes while the owner watches. Reads only our own records, so it is quick. */
  activity(address: string) {
    const { store } = this.o;
    return {
      deals: store.dealsOf(address).map((d) => ({
        id: d.id, stage: d.stage, until: d.until, incoming: d.recipient === address, terms: d.terms, amount: dollars(BigInt(d.units)),
        who: d.recipient === address ? d.sender : d.recipient,
      })),
      waiting: store.giftsFrom(address).map((g) => ({ number: g.number, to: g.recipient, amount: dollars(BigInt(g.units)) })),
      activity: store.activity(address).map((r) => ({
        id: r.id, kind: r.kind, incoming: r.recipient === address, status: r.status, amount: dollars(BigInt(r.units!)),
        who: r.recipient === address ? r.sender : r.recipient, time: r.time, ready: r.proof !== null, error: r.error,
        deadline: r.kind === "hold" ? store.planned(r.sender, r.subject) : null,
        returned: r.gift !== null && store.gift(r.gift)?.status === "returned",
      })),
    };
  }

  /** The same, for an owner who wrote an email `seconds` ago and waits for it. */
  awaited(address: string, subject: string, seconds: number) {
    this.expect();
    return { ...this.activity(address), stray: this.o.store.stray(subject, address, now() - Math.min(seconds, HOUR) - 5) };
  }

  private terms(subject: string) {
    const command = parse(subject);
    return command?.kind === "hold" ? command.terms : "";
  }

  /** The money is locked: remembers the deal and tells both people, in the thread that made it. */
  private async held(r: Request, result: Result) {
    const { inbux, store } = this.o;
    const number = String(result.value);
    const { until } = await inbux.read("deal", { number: BigInt(number) });
    store.addDeal({
      id: r.id, number, sender: r.sender, recipient: r.recipient!, units: r.units!, subject: r.subject, terms: this.terms(r.subject),
      thread: r.message_id, stage: STAGE.working, until: Number(until), history: JSON.stringify([[STAGE.working, Date.now(), result.hash]]), hinted: 0,
    });
    store.update(r.id, { status: "done", tx: result.hash, error: null });
    store.mark(r.id, "settled");
    await this.tellDeal(store.deal(r.id)!);
  }

  /** Two emails about where a deal is now. Both people find them in the conversation that made it. */
  private async tellDeal(d: Deal) {
    const { store, url, inbux } = this.o;
    const amount = dollars(BigInt(d.units));
    const what = d.terms ? ` for: ${d.terms}` : "";
    const [payerEnd, workerEnd] = [this.date(d.until, d.sender, d.recipient), this.date(d.until, d.recipient, d.sender)];
    const see = { text: "See the deal", url: `${url}/deal/${d.id}` };
    const days = inbux.deployment.delay >= 86_400 ? `${Math.round(inbux.deployment.delay / 86_400)} days` : `${Math.round(inbux.deployment.delay / 60)} minutes`;
    const say = (to: string, other: string, title: string, lines: string[], button = see) =>
      this.post(letter({ to, copyTo: other, subject: `Re: ${d.subject.slice(0, 200)}`, title, lines, button, replyTo: d.thread, plain: true }));
    const payer = (title: string, lines: string[], button = see) => say(d.sender, d.recipient, title, lines, button);
    const worker = (title: string, lines: string[], button = see) => say(d.recipient, d.sender, title, lines, button);
    switch (d.stage) {
      case STAGE.working: {
        const known = store.credentialsOf(d.recipient).length > 0;
        if (JSON.parse(d.history).length > 1) {
          await payer(`${d.recipient} has more time`, [`The new deadline is ${payerEnd}. If they have not delivered by then, the money comes back to you by itself.`]);
          return worker("You have more time", [`${d.sender} moved the deadline to ${workerEnd}. ${amount} stays locked for you until then.`,
            "When the work is done, reply to this email. Start with the word Done and attach the work."]);
        }
        await payer(`${amount} is held for ${d.recipient}`, [
          `If they have not delivered by ${payerEnd}, the money comes back to you by itself.`,
          "When they reply that they are done, we ask you to look at it."]);
        return worker(`${amount} is held for you`, [
          `${d.sender} locked it on Stellar${what}`,
          "When the work is done, reply to this email. Start with the word Done and attach the work. They get your reply too.",
          `Do that before ${workerEnd}. They then have ${days} to look at it. If they say nothing, you are paid by itself.`,
          ...(known ? [] : [`You need an account to be paid. Opening one takes about a minute: ${url}`])]);
      }
      case STAGE.delivered:
        await payer(`${d.recipient} says it is done`, [
          "Look at their reply. If it is what you asked for, pay them with your fingerprint or face.",
          `If it is not, say so on the same page before ${payerEnd}. After that they are paid by itself.`], { ...see, text: "Pay or object" });
        return worker("Your delivery counts", [`${d.sender} has until ${workerEnd} to look at it. If they say nothing, you are paid by itself.`]);
      case STAGE.disputed:
        await payer("The money stays locked", [`You objected. Nothing moves until you pay, or ${d.recipient} gives it back. Reply here to talk it over.`]);
        return worker(`${d.sender} objected`, ["The money stays locked until they pay or you give it back. Reply here to talk it over."]);
      case STAGE.paid:
        await payer(`${amount} paid to ${d.recipient}`, ["The deal is finished."]);
        return worker(`You have ${amount}`, [`${d.sender} paid you${what}`, "It is in your account."]);
      case STAGE.returned:
        await payer(`You have your ${amount} back`, ["The deal has ended. The money is in your account."]);
        return worker(`${amount} went back to ${d.sender}`, ["The deal has ended."]);
    }
  }
  private hint(d: Deal, replyTo: string) {
    return this.post(letter({
      to: d.recipient, subject: `Re: ${d.subject.slice(0, 200)}`, replyTo, copyTo: d.sender, plain: true, title: "Is it finished?",
      lines: ["If this was your delivery, reply once more and start with the word Done. If you are still working, carry on: you will not get this message again."],
    }));
  }

  /** Sends a worker's reply to the contract, which compares it with the email that made the deal. */
  private async deliver(r: Request, sender: Identity, known: boolean): Promise<void> {
    const { inbux, prover, store, url } = this.o;
    const d = store.deal(r.deal!)!;
    // Delivered before, but we may have missed it.
    if (await this.sync(d, null)) return store.update(r.id, { status: "done" });
    if (d.stage !== STAGE.working) throw new Problem(REASONS[23]!);
    if (d.until < now()) throw new Problem(`The deadline was ${this.date(d.until, d.recipient, d.sender)}.`);
    if (!known) {
      store.update(r.id, { status: "paused" });
      return this.reply(r, "Open your account first", [
        `${dollars(BigInt(d.units))} needs an account to go to. Opening one takes about a minute, and then your reply counts by itself.`,
      ], { text: "Open your account", url });
    }
    const proven = await prover.prove("own", Buffer.from(r.signed), sender.code);
    store.update(r.id, { status: "sending" });
    const { hash } = await inbux.call("deliver", { email: this.email(r, proven), deal: BigInt(d.number) });
    store.update(r.id, { status: "done", tx: hash });
    await this.sync(d, hash);
  }

  /** Brings our copy of a deal up to date with Stellar. True if it had moved on; then both people hear of it. */
  private async sync(d: Deal, tx: string | null): Promise<boolean> {
    const { stage, until } = await this.o.inbux.read("deal", { number: BigInt(d.number) });
    const moved = this.o.store.moveDeal(d.id, Number(stage), Number(until), tx);
    if (moved) await this.tellDeal(this.o.store.deal(d.id)!);
    return moved;
  }

  /** Does what time has decided. Anyone could do this. */
  private async settleDeals() {
    for (const d of this.o.store.dueDeals(now() - 5)) {
      try {
        const { hash } = await this.o.inbux.call("settle", { deal: BigInt(d.number) });
        await this.sync(d, hash);
      } catch (e) {
        if (!(e instanceof Refused)) console.error(e);
        // Perhaps it moved on without us. Anything else is tried again later.
        else await this.sync(d, null);
      }
    }
  }

  /** What the deal's page shows. */
  dealView(id: string, reader?: string) {
    const d = this.o.store.deal(id);
    if (!d) return;
    const reply = this.o.store.replyTo(id);
    return {
      id, number: d.number, from: d.sender, to: d.recipient, amount: dollars(BigInt(d.units)), terms: d.terms, stage: d.stage, until: d.until, now: now(),
      reading: d.stage === STAGE.working && !!reply && ["waiting", "sending"].includes(reply.status), paused: d.stage === STAGE.working && reply?.status === "paused",
      review: this.o.inbux.deployment.delay, history: JSON.parse(d.history), role: reader === d.sender ? "payer" : reader === d.recipient ? "worker" : null,
    };
  }
  /** What a passkey signs for a step of a deal. */
  stepView(id: string, step: Step) {
    const d = this.o.store.deal(id);
    if (!d || d.stage >= STAGE.paid) throw new Problem(REASONS[d ? 23 : 20]!);
    const { passphrase, contract, site } = this.o.inbux.deployment;
    return { number: d.number, now: now(), credentials: this.o.store.credentialsOf(step === "refund" ? d.recipient : d.sender), passphrase, contract, site };
  }
  async step(id: string, step: Step, approval: Approval, until?: unknown) {
    this.stepView(id, step);
    const d = this.o.store.deal(id)!;
    if (step === "more_time") {
      if (d.stage !== STAGE.working || d.until < now()) throw new Problem("The deadline has passed, or the work is here already.");
      if (!Number.isInteger(until) || (until as number) <= d.until) throw new Problem("Pick a later deadline than the one you have.");
      if ((until as number) > now() + LONGEST_DEAL) throw new Problem("Pick a deadline within 90 days.");
    }
    try {
      const { hash } = await this.o.inbux.call(step, { deal: BigInt(d.number), ...(step === "more_time" && { until: BigInt(until as number) }), approval });
      await this.sync(d, hash);
      return { tx: hash };
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      await this.sync(d, null).catch(() => {});
      throw new Problem(e instanceof Refused && e.code === 7 ? "They have no account yet, so there is nowhere to pay." : this.explain(e));
    }
  }

  get deadline() {
    return this.o.deadline ?? 7 * 24 * HOUR;
  }

  /**
   * Sends a real, signed and proven email that does not belong to this deal to Stellar, to show
   * that it is refused. Our own checks would stop it sooner; this goes past them.
   */
  async cheatDeal(id: string, raw: Buffer, how: DealCheat) {
    const { inbux, store, prover, pepper } = this.o;
    const d = store.deal(id)!;
    if (d.stage !== STAGE.working) throw new Problem("You can try this until Joanne has delivered.");
    const mail = await readMail(raw, this.o.lookup);
    const sender = await prover.identify(mailboxOf(mail.from)!, pepper);
    const proven = await prover.prove("own", mail.signed, sender.code);
    const worker = Buffer.from((await prover.identify(d.recipient, pepper)).id, "hex");
    const args = { email: emailArgument(proven, mail.signature, mail.modulus), deal: BigInt(d.number) };
    const code = await inbux.resources("deliver", args).then(() => undefined, (e) => (e instanceof Refused ? e.code : undefined));
    const { ok, hash } = await inbux.cheat("deliver", args, inbux.reads([["Deal", BigInt(d.number)], ["Account", worker]]));
    return {
      how, from: mailboxOf(mail.from), refused: !ok, tx: hash,
      reason: ok ? "Stellar accepted it. That should never happen." : REASONS[code!] ?? "Stellar refused it.",
    };
  }

  /** What the owner sees after signing in. */
  async account(address: string) {
    const { inbux, prover, pepper } = this.o;
    const { id, code } = await prover.identify(address, pepper);
    const account = await inbux.read("account", { id: Buffer.from(id, "hex") });
    const recovery = await inbux.read("recovery", { id: Buffer.from(id, "hex") });
    return {
      address, replacedAt: recovery ? Number(recovery.ready_at) : null, recoveryCode: code, balance: dollars(account?.balance ?? 0n),
      ...this.activity(address),
    };
  }

  /** Whether this passkey controls the account now. One that waits for recovery does not. */
  async controls(address: string, passkey: Uint8Array): Promise<boolean> {
    const { id } = await this.o.prover.identify(address, this.o.pepper);
    const account = await this.o.inbux.read("account", { id: Buffer.from(id, "hex") });
    return !!account && Buffer.from(account.passkey).equals(passkey);
  }

  private async recoveryOf(address: string) {
    const { id } = await this.o.prover.identify(address, this.o.pepper);
    return { id: Buffer.from(id, "hex"), recovery: await this.o.inbux.read("recovery", { id: Buffer.from(id, "hex") }) };
  }
  /** What the current passkey signs to stop a recovery. */
  async cancelView(address: string) {
    const { recovery } = await this.recoveryOf(address);
    if (!recovery) throw new Problem("There is nothing to cancel.");
    const { passphrase, contract, site } = this.o.inbux.deployment;
    return { passkey: hex(recovery.passkey), now: now(), credentials: this.o.store.credentialsOf(address), passphrase, contract, site };
  }
  async cancelRecovery(address: string, approval: Approval) {
    const { id } = await this.recoveryOf(address);
    try {
      const { hash } = await this.o.inbux.call("cancel_recovery", { id, approval });
      this.o.store.endRecovery(address);
      return { tx: hash };
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      throw new Problem(this.explain(e));
    }
  }

  async addTestDollars(address: string) {
    const { inbux, prover, pepper } = this.o;
    const account = Buffer.from((await prover.identify(address, pepper)).id, "hex");
    const { hash } = await inbux.call("deposit", { from: inbux.sender.keypair.publicKey(), account, amount: WELCOME });
    return { tx: hash, added: dollars(WELCOME) };
  }

  /** What a passkey signs to take back money nobody has collected. */
  takeBackView(address: string, number: string) {
    const gift = this.o.store.gift(number);
    if (gift?.sender !== address || gift.status !== "waiting") throw new Problem("That money is not waiting any more.");
    const { passphrase, contract, site } = this.o.inbux.deployment;
    return { number, now: now(), credentials: this.o.store.credentialsOf(address), passphrase, contract, site };
  }
  async takeBack(address: string, number: string, approval: Approval) {
    this.takeBackView(address, number);
    try {
      const { hash } = await this.o.inbux.call("take_back", { gift: BigInt(number), approval });
      this.o.store.closeGift(number, "returned");
      return { tx: hash };
    } catch (e) {
      if (!(e instanceof Refused)) console.error(e);
      throw new Problem(this.explain(e));
    }
  }

  private async welcome(r: Request, sender: Identity) {
    const { inbux, store, url, address } = this.o;
    const account = Buffer.from(sender.id, "hex");
    const lines = [];
    for (const g of store.giftsFor(sender.address)) {
      // The account is open either way, so a problem here must not look like a failure.
      if (await this.collect(g)) lines.push(`You received ${dollars(BigInt(g.units))} from ${g.sender}.`);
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
      `To pay someone, email ${address} with a subject like: Send $20 to name@gmail.com`,
      `Keep this recovery code. With it you can use your money even if Inbux disappears: ${sender.code}`,
    ], { text: "Open Inbux", url });
    for (const waiting of store.paused(sender.address)) {
      store.update(waiting.id, { status: "waiting" });
      this.handle(waiting).catch(console.error);
    }
  }

  private async recovering(r: Request, id: Buffer, code: string) {
    const recovery = await this.o.inbux.read("recovery", { id });
    this.o.store.addRecovery(r.sender, code, Number(recovery.ready_at));
    await this.reply(r, "A new passkey was requested", [
      `It takes over on ${this.date(Number(recovery.ready_at), r.sender)}.`,
      "If this was not you, sign in with your current passkey and cancel it before then. Someone else may be in your Gmail, so change its password too.",
    ], { text: "See my account", url: `${this.o.url}/account` });
  }

  private explain(e: unknown): string {
    if (e instanceof Problem) return e.message;
    if (e instanceof Refused) return REASONS[e.code!] ?? "Stellar refused this request.";
    if (e instanceof Unconfirmed) return "Stellar has not confirmed this yet. Please check again in a minute.";
    return "Something went wrong on our side. Please try again.";
  }
  private reply(r: Request, title: string, lines: string[], button?: { text: string; url: string }) {
    return this.post(letter({ to: r.sender, subject: answer(r), title, lines, replyTo: r.message_id, ...(button && { button }) }));
  }
  /** A lost email must not undo a payment that happened. */
  private async post(l: Letter) {
    await this.o.send(l).catch((e) => console.error("could not send an email:", e.message));
  }
}
