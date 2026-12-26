import { get, link, post, practice } from "../api.ts";
import { go, type Page } from "../app.ts";
import { compose } from "../compose.ts";
import { approve, fromHex } from "../passkey.ts";
import { action, face, h, icons, sum } from "../ui.ts";
import { signInButton } from "./open.ts";

interface Account {
  address: string;
  recoveryCode: string;
  /** When another passkey takes over, in seconds. */
  replacedAt: number | null;
  balance: string;
  waiting: { number: string; to: string; amount: string }[];
  activity: { id: string; kind: string; incoming: boolean; status: string; amount: string; who: string; time: number; ready: boolean; returned: boolean }[];
}
const STATUS: Record<string, string> = { sending: "Sending", unconfirmed: "Checking", failed: "Did not go through" };

let before: number | undefined;
/** The balance. It counts up or down only when the money changed while the person was here. */
function money(balance: string) {
  const el = h("span", { "aria-hidden": "true" }, sum(balance));
  const [from, to] = [before, Number(balance.replace(/[$,]/g, ""))];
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

export const account: Page = async ({ config, redraw }) => {
  const a = await get<Account>("/account").catch(() => undefined);
  if (!a) {
    before = undefined;
    return h("section", { class: "card door" }, h("span", { class: "door-mark" }, icons.logo()),
      h("h1", {}, "Sign in to Inbux"), h("p", { class: "soft" }, "Use the passkey you made on this device."), signInButton("Sign in", ""),
      h("p", { class: "door-end" }, h("a", { href: link("/open") }, "Open an account"), h("a", { href: link("/recover") }, "I lost my passkey")));
  }

  const amount = h("input", { name: "amount", inputmode: "decimal", autocomplete: "off", placeholder: "0", "aria-label": "Dollars" });
  const to = h("input", { name: "to", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "name@gmail.com", "aria-label": "To" });
  const error = h("p", { class: "error", role: "alert" });
  const write = (e: Event) => {
    e.preventDefault();
    const [n, who] = [amount.value.trim().replace(/^\$/, ""), to.value.trim()];
    const known = /^[^@\s]+@gmail\.com$/i.test(who) || /^(?:[GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/i.test(who);
    error.textContent = !/^\d+(\.\d{1,7})?$/.test(n) || Number(n) === 0 ? "Enter an amount, like 20 or 20.50."
      : !known ? "Enter a Gmail address or a Stellar address." : "";
    if (!error.textContent) compose(config.address, `Send $${n} to ${who}`, a.address);
  };
  const cancelled = (now: number, r: Account["activity"][number]) => r.status === "waiting" && now > r.time + 3600;
  const now = Date.now() / 1000;
  const state = (r: Account["activity"][number]) =>
    r.returned ? "You took it back" : cancelled(now, r) ? "Expired, not sent" : r.status === "waiting" ? "Needs your approval" : STATUS[r.status] ?? when(r.time);
  // The last people this person paid, ready to be paid again.
  const people = [...new Set(a.activity.filter((r) => !r.incoming && r.who.includes("@")).map((r) => r.who))].slice(0, 4);
  const balance = h("h1", { class: "balance", "aria-label": `Balance ${a.balance}` }, money(a.balance));
  // Longer numbers are written smaller, so they always fit.
  balance.style.setProperty("--n", String(a.balance.length));
  const pick = (value: string) => h("button", { type: "button", class: "chip", onclick: () => { amount.value = value; error.textContent = ""; to.focus(); } }, `$${value}`);

  return h("div", { class: "account" },
    h("div", { class: "me" }, face(a.address), h("p", {}, ...named(a.address)),
      h("button", { type: "button", class: "quiet", onclick: async () => { await post("/session/end"); go(link("/")); } }, "Sign out")),
    a.replacedAt !== null && h("section", { class: "card stack alarm", role: "alert" },
      h("h2", {}, "Someone asked to replace your passkey"),
      h("p", {}, `A new passkey takes over on ${new Date(a.replacedAt * 1000).toLocaleString()}. If this was not you, cancel it now and change your Gmail password.`),
      action("Cancel it", "Waiting for you…", async () => {
        const view = await get("/recovery");
        await post("/recovery", await approve(view, "cancel recovery", fromHex(view.passkey)));
        redraw();
      }, "danger")),
    h("div", { class: "account-main" },
      h("section", { class: "wallet" },
        h("p", { class: "wallet-top" }, h("span", {}, "Available balance"), h("span", { class: "wallet-lock" }, icons.lock(), "Only your passkey can move it")),
        balance,
        action("Add $50", "Adding…", async () => { await post("/account/add"); redraw(); }, "white")),
      h("form", { class: "card ask", onsubmit: write },
        h("h2", {}, "Send money"),
        h("div", { class: "ask-amount" }, h("span", { "aria-hidden": "true" }, "$"), amount),
        h("div", { class: "chips", role: "group", "aria-label": "Amounts" }, ["10", "20", "50", "100"].map(pick)),
        h("div", { class: "ask-to" }, h("span", { "aria-hidden": "true" }, "To"), to),
        people.length > 0 && h("div", { class: "chips", role: "group", "aria-label": "People you paid" }, people.map((who) =>
          h("button", { type: "button", class: "chip who-chip", onclick: () => { to.value = who; error.textContent = ""; (amount.value ? to : amount).focus(); } }, face(who), h("span", { class: "name" }, who.split("@")[0]!)))),
        error,
        h("button", { type: "submit", class: "wide" }, practice() ? "Put it in the mailbox" : "Write it in Gmail", icons.arrow()),
        h("p", { class: "small soft" }, "Nothing moves until you approve it with your passkey. A Stellar address works too."))),
    h("div", { class: "account-side" },
      a.waiting.length > 0 && h("section", { class: "card" }, h("h2", {}, "Waiting to be claimed"), a.waiting.map((g) => h("div", { class: "gift" },
        h("p", {}, h("b", {}, g.amount), h("span", {}, `for ${g.to}`)),
        action("Take back", "Waiting for you…", async () => {
          const number = new Uint8Array(8);
          new DataView(number.buffer).setBigUint64(0, BigInt(g.number));
          await post(`/gifts/${g.number}`, await approve(await get(`/gifts/${g.number}`), "take back", number));
          redraw();
        }, "quiet")))),
      h("section", { class: "card" }, h("h2", {}, "Activity"),
        a.activity.length === 0 && h("p", { class: "soft none" }, "Your payments will show up here."),
        h("ul", { class: "list" }, a.activity.map((r) => h("li", { class: r.returned || cancelled(now, r) || r.status === "failed" ? "off" : "" }, h("a", { href: link(`/pay/${r.id}`) },
          face(r.who),
          h("span", { class: "who" }, h("b", {}, ...named(r.who)),
            h("span", { class: r.status === "waiting" && !cancelled(now, r) ? "todo" : "" }, r.status === "done" && !r.returned ? `${r.incoming ? "Received" : "Sent"} ${state(r)}` : state(r))),
          h("span", { class: `amount${r.incoming ? " in" : ""}` }, r.incoming ? `+${r.amount}` : r.amount)))))),
      h("details", { class: "card code" }, h("summary", {}, "Recovery code", h("i", { "aria-hidden": "true" })),
        h("p", { class: "small soft" }, "Keep it somewhere safe. It is the secret behind your private proofs, for using your money without this website."),
        h("p", { class: "mono" }, a.recoveryCode))));
};
