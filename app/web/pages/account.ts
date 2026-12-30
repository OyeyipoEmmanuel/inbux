import { box, get, link, post, practice, Refusal } from "../api.ts";
import { go, type Page } from "../app.ts";
import { compose, otherWay, waiting, type More } from "../compose.ts";
import { again, deadline, held, place as stageOf, short, type Deal } from "../deals.ts";
import { journey, type View } from "../journey.ts";
import { approve, fromHex, type ToApprove } from "../passkey.ts";
import { tell } from "../share.ts";
import { action, face, h, icons, repeat, sum, titled } from "../ui.ts";
import { signInButton } from "./open.ts";

interface Payment {
  id: string;
  kind: string;
  incoming: boolean;
  status: string;
  amount: string;
  who: string;
  time: number;
  ready: boolean;
  returned: boolean;
  error: string | null;
  /** The deadline picked while writing the email, in seconds. */
  deadline: number | null;
}
/** The part that changes while the owner watches. */
interface Live {
  waiting: { number: string; to: string; amount: string }[];
  activity: Payment[];
  deals: Deal[];
}
interface Account extends Live {
  address: string;
  recoveryCode: string;
  /** When another passkey takes over, in seconds. */
  replacedAt: number | null;
  balance: string;
}
/** An email this page asked for. */
interface Asked {
  subject: string;
  more?: More | undefined;
  write: () => void;
  since: number;
  /** The deadline that was picked for it. */
  until: number | null;
  /** It came, but from an address without an account. */
  stray?: boolean;
}
const STATUS: Record<string, string> = { sending: "Sending", unconfirmed: "Checking", failed: "Did not go through" };

const dollarsIn = (balance: string) => Number(balance.replace(/[$,]/g, ""));
/** Gmail ignores dots and anything after a plus. */
const mailbox = (who: string) => {
  const [name, domain] = who.toLowerCase().split("@");
  return domain ? `${name!.split("+")[0]!.replaceAll(".", "")}@${domain}` : who;
};

let before: number | undefined;
/** The balance. It counts up or down only when the money changed while the person was here. */
function money(balance: string) {
  const el = h("span", { "aria-hidden": "true" }, sum(balance));
  const [from, to] = [before, dollarsIn(balance)];
  before = to;
  if (from === undefined || from === to || !Number.isFinite(to) || matchMedia("(prefers-reduced-motion: reduce)").matches) return el;
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - start) / 700, 1);
    const n = from + (to - from) * (1 - (1 - t) ** 4);
    el.replaceChildren(...sum(t === 1 ? balance : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return el;
}

/** "today, 14:05", or the date for older payments. */
function when(seconds: number) {
  const d = new Date(seconds * 1000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return `${days === 0 ? "today" : days === 1 ? "yesterday" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}
/** An address that may break only before its @, or a short form of a Stellar address. */
const named = (who: string) => {
  const [name, domain] = who.split("@");
  return domain ? [name!, h("wbr"), `@${domain}`] : [who.length > 40 ? `${who.slice(0, 6)}…${who.slice(-6)}` : who];
};

const HOUR = 3600;
const expired = (r: Payment) => r.status === "waiting" && Date.now() / 1000 > r.time + HOUR;
const moving = (r: Payment) => r.status === "sending" || r.status === "unconfirmed";
/** The money left this account and did not come back. */
const left = (r: Payment) => !r.incoming && r.status === "done" && !r.returned;
const state = (r: Payment) =>
  r.returned ? "You took it back" : expired(r) ? "Expired, not sent"
  : r.status === "waiting" ? (r.ready ? "Needs your approval" : "Getting ready")
  : r.status === "done" ? `${r.incoming ? "Received" : "Sent"} ${when(r.time)}` : STATUS[r.status] ?? when(r.time);
/** The email we wait for, as the server reads it. */
const about = (a: Asked) => btoa(JSON.stringify([a.subject, Math.round((Date.now() - a.since) / 1000)])).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Follows one payment from the email to Stellar. */
function follower(address: string, from: string, usual: number, close: () => void, changed: () => void) {
  const { node, show } = journey("h2");
  const steps = ["Email received", "Private proof made", "Approved with your passkey", "Money moved on Stellar"];
  const quiet = (label: string, onclick: (e: Event) => void) => h("button", { type: "button", class: "quiet", onclick }, label);

  const due = deadline(usual);
  let dueFor = "";

  const approveNow = (r: Payment) => action("Approve with my passkey", "Waiting for you…", async () => {
    // Fresh, because the approval's time limit starts at the server's clock.
    const view = await get<ToApprove & { digest: string }>(`/requests/${r.id}`);
    const time = r.kind === "hold" ? due.seconds() : 0;
    const approval = await approve(view, r.kind, r.kind === "hold" ? held(view.digest, time) : fromHex(view.digest));
    show(sending(r));
    await post(`/requests/${r.id}/approve`, { ...approval, time }).finally(changed);
  }, "wide");

  const sending = (r: Payment): View => ({
    state: "busy", title: r.kind === "hold" ? `Locking ${r.amount}` : `Sending ${r.amount}`, text: `${r.kind === "hold" ? "For" : "To"} ${r.who}. Stellar is confirming it.`, steps, over: 3,
  });
  const view = (deal: Deal | undefined, r: Payment | undefined, asked: Asked | undefined, gift: boolean): View => {
    if (deal) {
      return {
        state: "done", title: `${deal.amount} is held for ${short(deal.who)}`, text: "It is locked on Stellar. We wrote to them in your conversation.",
        end: () => h("div", { class: "row" }, h("a", { class: "button", href: link(`/deal/${deal.id}`) }, "See the deal"), quiet("Close", close)),
      };
    }
    if (!r && asked?.stray) {
      return {
        state: "bad", title: "That came from another Gmail", text: `Your email arrived, but not from ${from}. Switch to that account in Gmail and send it again. No money was moved.`,
        end: () => h("div", { class: "row" }, h("button", { type: "button", onclick: asked.write }, "Write it again"), quiet("Cancel", close)),
      };
    }
    if (!r) {
      const other = asked && otherWay(address, asked.subject, asked.more);
      return {
        state: "busy", ...waiting(from), steps,
        end: () => h("div", { class: "row" }, asked && quiet("Write it again", asked.write), other && quiet(other.label, other.run), quiet("Cancel", close)),
      };
    }
    if (r.status === "done") {
      const told = tell({ to: r.who, amount: r.amount, waiting: gift });
      const next = h("div", { class: "row" }, h("button", { type: "button", class: told ? "quiet" : "", onclick: close }, "Send another"),
        h("a", { class: "button quiet", href: link(`/pay/${r.id}`) }, "See the receipt"));
      return { state: "done", title: `${r.amount} sent`, text: gift ? `${r.who} has no account yet, so it is waiting for them.` : `${r.who} has it now.`, end: () => h("div", { class: "stack" }, told, next) };
    }
    if (r.status === "failed") return { state: "bad", title: "This did not go through", text: `${r.error ?? "Please try again."} No money was moved.`, end: () => quiet("Try again", close) };
    if (expired(r)) return { state: "bad", title: "This request has expired", text: "No money was moved.", end: () => quiet("Try again", close) };
    if (moving(r)) return sending(r);
    if (!r.ready) return { state: "busy", title: "We got your email", text: `Getting ${r.amount} ${r.kind === "hold" ? "for" : "to"} ${r.who} ready. The private proof takes about 20 seconds.`, steps, over: 1 };
    if (r.kind === "hold" && dueFor !== r.id) {
      dueFor = r.id;
      due.reset(asked?.until ?? r.deadline);
    }
    return {
      state: "you", title: `Approve ${r.amount}`, text: [`${r.kind === "hold" ? "For" : "To"} ${r.who}. Nothing moves until you approve.`, r.error && ` ${r.error}`].filter(Boolean).join(""), steps, over: 2,
      end: () => h("div", { class: "stack tight" }, r.kind === "hold" && due.node, approveNow(r), h("div", {}, quiet("Not now", close))),
    };
  };
  return { node, update: (...o: Parameters<typeof view>) => show(view(...o)) };
}

export const account: Page = async ({ config, page, redraw }) => {
  const first = await get<Account>("/account").catch((e) => {
    if (e instanceof Refusal && e.status === 401) return;
    throw e;
  });
  if (!first) {
    before = undefined;
    return h("section", { class: "card door" }, icons.logo(),
      h("h1", {}, "Sign in to Inbux"), h("p", { class: "soft" }, "Use the passkey you made on this device."), signInButton("Sign in", ""),
      h("p", {}, "Don’t have an account yet? ", h("a", { href: link("/open") }, "Open one")),
      h("p", { class: "door-end" }, h("a", { href: link("/recover") }, "I lost my passkey")));
  }
  let a = first;

  // The form, which gives way to the progress of what it sent.
  const amount = h("input", { name: "amount", inputmode: "decimal", autocomplete: "off", placeholder: "0", "aria-label": "Dollars" });
  const to = h("input", { name: "to", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "name@gmail.com", "aria-label": "To" });
  const error = h("p", { class: "error", role: "alert" });
  const people = h("div", { class: "chips", role: "group", "aria-label": "People you paid" });
  const pick = (value: string) => h("button", { type: "button", class: "chip", onclick: () => { amount.value = value; error.textContent = ""; to.focus(); } }, `$${value}`);
  /** Whether the money waits until the work is done. */
  let deal = false;
  const terms = h("input", { name: "terms", autocomplete: "off", maxlength: "60", placeholder: "Logo design", "aria-label": "What for" });
  const what = h("div", { class: "ask-to", hidden: true }, h("span", { "aria-hidden": "true" }, "For"), terms);
  const due = deadline(config.deadline);
  const by = h("div", { class: "ask-to", hidden: true }, h("span", { "aria-hidden": "true" }, "Due"), due.input);
  const hint = h("p", { class: "small soft" });
  const modes = ([["Send now", false], ["Pay when it’s done", true]] as const).map(([label, value]) =>
    h("button", { type: "button", onclick: () => choose(value) }, label));
  const choose = (value: boolean) => {
    deal = value;
    modes.forEach((b, i) => b.setAttribute("aria-pressed", String(!!i === deal)));
    what.hidden = by.hidden = !deal;
    due.fresh();
    error.textContent = "";
    hint.textContent = deal
      ? `The money is locked on Stellar. They are paid when they reply that it is done and you agree. If they miss the deadline, it comes back.`
      : "Nothing moves until you approve it with your passkey. A Stellar address works too.";
    // In practice mode, Joanne is the one who can answer.
    if (deal && practice() && !to.value) get<{ friend: string }>(`/box/${box()}`).then((b) => { to.value ||= b.friend; }).catch(() => {});
  };
  const submit = (e: Event) => {
    e.preventDefault();
    const why = terms.value.trim();
    const [n, who] = [amount.value.trim().replace(/^\$/, ""), to.value.trim()];
    const known = /^[^@\s]+@gmail\.com$/i.test(who) || /^(?:[GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/i.test(who);
    error.textContent = !/^\d+(\.\d{1,7})?$/.test(n) || Number(n) === 0 ? "Enter an amount, like 20 or 20.50."
      : Number(n) > dollarsIn(a.balance) ? `You have ${a.balance}. ${dollarsIn(a.balance) ? "Enter that much or less." : "Add money first."}`
      : deal && !who.includes("@") ? "Enter a Gmail address. They deliver by replying to an email."
      : !known ? "Enter a Gmail address or a Stellar address."
      : mailbox(who) === mailbox(a.address) ? "That is your own address."
      : deal && !why ? "Say what the money is for."
      : deal && !/^[\x20-\x7e]*$/.test(why) ? "Use plain letters for what it is for." : "";
    let until: number | null = null;
    try {
      if (deal && !error.textContent) until = due.until();
    } catch (e) {
      error.textContent = (e as Error).message;
    }
    if (error.textContent) return;
    const subject = deal ? `Hold $${n} for ${who}: ${why}` : `Send $${n} to ${who}`;
    const more = deal ? { cc: who, body: `I am putting $${n} aside for this. Inbux locks it on Stellar and writes to you in this conversation.` } : undefined;
    const write = () => {
      following = { asked: { subject, more, write, until, since: Date.now() }, seen: new Set(a.activity.map((r) => r.id)) };
      // Kept for the approval, which may happen on another device. It still asks if this gets lost.
      if (until) post("/plans", { subject, until }).catch(() => {});
      compose(config.address, subject, a.address, more);
      follow();
    };
    write();
  };
  const form = h("form", { class: "card ask", novalidate: true, onsubmit: submit, oninput: () => { error.textContent = ""; } },
    h("h2", { class: "unseen" }, "Send money"),
    h("div", { class: "modes", role: "group", "aria-label": "When to pay" }, modes),
    h("div", { class: "ask-amount" }, h("span", { "aria-hidden": "true" }, "$"), amount),
    h("div", { class: "chips", role: "group", "aria-label": "Amounts" }, ["10", "20", "50", "100"].map(pick)),
    h("div", { class: "ask-to" }, h("span", { "aria-hidden": "true" }, "To"), to), what, by, people, error,
    h("button", { type: "submit", class: "wide" }, practice() ? "Put it in the mailbox" : "Write it in Gmail", icons.arrow()),
    hint);
  const old = again.take();
  if (old) {
    amount.value = old.amount.replace(/[$,]/g, "");
    to.value = old.to;
    terms.value = old.terms;
  }
  choose(!!old);

  let following: { id?: string; asked?: Asked; seen: Set<string> } | undefined;
  const closed = new Set<string>();
  const close = () => {
    if (following?.id) closed.add(following.id);
    following = undefined;
    amount.value = "";
    to.value = "";
    terms.value = "";
    due.reset();
    follow();
  };
  const progress = follower(config.address, a.address, config.deadline, close, () => look());
  const panel = h("section", { class: "card", tabindex: "-1" }, progress.node);
  const place = h("div", { class: "as-is" }, form);
  /** Shows the payment being followed. True when it has just finished. */
  let finished = "";
  const follow = (): boolean => {
    // An email sent a moment ago, also when this page was closed in between.
    const recent = a.activity.find((r) => !r.incoming && !closed.has(r.id) && !following?.seen.has(r.id)
      && (moving(r) || (r.status === "waiting" && Date.now() / 1000 < r.time + 600) || !!following));
    if (!following && recent) following = { seen: new Set() };
    if (following && !following.id && recent) following.id = recent.id;
    if (!following) {
      titled();
      if (!form.isConnected) place.replaceChildren(form);
      return false;
    }
    const r = a.activity.find((x) => x.id === following!.id);
    const made = a.deals.find((x) => x.id === following!.id);
    if (!panel.isConnected) place.replaceChildren(panel);
    progress.update(made, r, following.asked, !!r && a.waiting.some((g) => g.to === r.who));
    const now = (!!made || r?.status === "done") && finished !== following.id;
    if (now) finished = following.id!;
    return now;
  };

  const balance = h("h1", { class: "balance" });
  const alarm = h("div", { class: "as-is" });
  const gifts = h("div", { class: "as-is" });
  const deals = h("div", { class: "as-is" });
  const list = h("ul", { class: "list" });
  const none = h("p", { class: "soft none" }, "Your payments will show up here.");
  let rows: Set<string> | undefined;

  const drawLists = () => {
    gifts.replaceChildren(...(a.waiting.length === 0 ? [] : [h("section", { class: "card" }, h("h2", {}, "Waiting to be claimed"), a.waiting.map((g) => h("div", { class: "gift" },
      h("p", {}, h("b", {}, g.amount), h("span", {}, `for ${g.to}`)),
      action("Take back", "Waiting for you…", async () => {
        const number = new Uint8Array(8);
        new DataView(number.buffer).setBigUint64(0, BigInt(g.number));
        await post(`/gifts/${g.number}`, await approve(await get(`/gifts/${g.number}`), "take back", number));
        await load();
      }, "quiet"))))]));
    deals.replaceChildren(...(a.deals.length === 0 ? [] : [h("section", { class: "card" }, h("h2", {}, "Deals"), h("ul", { class: "list" }, a.deals.map((d) =>
      h("li", { class: d.stage === 4 ? "off" : "" }, h("a", { href: link(`/deal/${d.id}`) }, face(d.who),
        h("span", { class: "who" }, h("b", {}, d.terms || short(d.who)), h("span", { class: d.stage === 1 && !d.incoming ? "todo" : "" }, stageOf(d))),
        h("span", { class: `amount${d.stage === 3 ? (d.incoming ? " in" : " gone") : ""}` }, `${d.stage === 3 ? (d.incoming ? "+" : "-") : ""}${d.amount}`))))))]));
    none.hidden = a.activity.length > 0;
    list.replaceChildren(...a.activity.map((r) => h("li", { class: `${r.returned || expired(r) || r.status === "failed" ? "off" : ""}${rows && !rows.has(r.id) ? " new" : ""}` },
      h("a", { href: link(`/${r.kind === "hold" ? "approve" : "pay"}/${r.id}`) }, face(r.who),
        h("span", { class: "who" }, h("b", {}, ...named(r.who)), h("span", { class: r.status === "waiting" && r.ready && !expired(r) ? "todo" : "" }, state(r))),
        h("span", { class: `amount${r.incoming ? " in" : left(r) ? " gone" : ""}` }, `${r.incoming ? "+" : left(r) ? "-" : ""}${r.amount}`)))));
    rows = new Set(a.activity.map((r) => r.id));
    // The last people this person paid, ready to be paid again.
    const paid = [...new Set(a.activity.filter((r) => !r.incoming && r.who.includes("@")).map((r) => r.who))].slice(0, 4);
    people.replaceChildren(...paid.map((who) =>
      h("button", { type: "button", class: "chip who-chip", onclick: () => { to.value = who; error.textContent = ""; (amount.value ? to : amount).focus(); } }, face(who), h("span", { class: "name" }, who.split("@")[0]!))));
  };
  let shownBalance = "";
  const drawMoney = () => {
    if (shownBalance === a.balance) return;
    shownBalance = a.balance;
    balance.setAttribute("aria-label", `Balance ${a.balance}`);
    // Longer numbers are written smaller, so they always fit.
    balance.style.setProperty("--n", String(a.balance.length));
    balance.replaceChildren(money(a.balance));
  };
  let warned: number | null = null;
  const drawAlarm = () => {
    if (warned === a.replacedAt) return;
    warned = a.replacedAt;
    alarm.replaceChildren(...(warned === null ? [] : [h("section", { class: "card stack alarm", role: "alert" },
      h("h2", {}, "Someone asked to replace your passkey"),
      h("p", {}, `A new passkey takes over on ${new Date(warned * 1000).toLocaleString()}. If this was not you, cancel it now and change your Gmail password.`),
      action("Cancel it", "Waiting for you…", async () => {
        const view = await get("/recovery");
        await post("/recovery", await approve(view, "cancel recovery", fromHex(view.passkey)));
        await load();
      }, "danger"))]));
  };

  const live = ({ waiting, activity, deals }: Live) => JSON.stringify([waiting, activity, deals]);
  let seen = "";
  let loaded = 0;
  /** Everything, with the balance as Stellar has it. */
  const load = async () => {
    a = await get<Account>("/account");
    [seen, loaded] = [live(a), Date.now()];
    drawMoney();
    drawAlarm();
    drawLists();
    follow();
  };
  /** Only what changes often. The rest follows when something did. */
  const look = async () => {
    const asked = following?.id ? undefined : following?.asked;
    const { stray, ...news } = await get<Live & { stray?: boolean }>(`/activity${asked ? `/${about(asked)}` : ""}`);
    if (asked) asked.stray = !!stray;
    if (live(news) === seen) {
      if (following && !following.id) follow();
      if (Date.now() - loaded > 30_000) await load();
      return;
    }
    seen = live(news);
    a = { ...a, ...news };
    // Let the check finish drawing before the balance moves.
    if (follow()) await pause(1100);
    drawLists();
    await load();
  };
  [seen, loaded] = [live(a), Date.now()];
  drawMoney();
  drawAlarm();
  drawLists();
  follow();
  setTimeout(() => repeat(page, async () => {
    try {
      await look();
    } catch (e) {
      if (!(e instanceof Refusal && e.status === 401)) throw e;
      redraw();
      return null;
    }
    return following && finished !== following.id ? 1000 : 3000;
  }, () => !!following && finished !== following.id), 1000);

  return h("div", { class: "account" },
    h("div", { class: "me" }, face(a.address), h("p", {}, ...named(a.address)),
      h("button", { type: "button", class: "quiet", onclick: async () => { await post("/session/end"); go(link("/")); } }, "Sign out")),
    alarm,
    h("div", { class: "account-main" },
      h("section", { class: "wallet" },
        h("p", { class: "wallet-top" }, h("span", {}, "Available balance"), h("span", { class: "wallet-lock" }, icons.lock(), "Only your passkey can move it")),
        balance,
        action("Add $50", "Adding…", async () => { await post("/account/add"); await load(); }, "white")),
      place),
    h("div", { class: "account-side" }, deals, gifts,
      h("section", { class: "card" }, h("h2", {}, "Activity"), none, list),
      h("details", { class: "card code" }, h("summary", {}, "Recovery code", h("i", { "aria-hidden": "true" })),
        h("p", { class: "small soft" }, "Keep it somewhere safe. It is the secret behind your private proofs, for using your money without this website."),
        h("p", { class: "mono" }, a.recoveryCode))));
};
