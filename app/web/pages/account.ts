import { get, link, post, practice } from "../api.ts";
import { go, type Page } from "../app.ts";
import { purse } from "../art.ts";
import { compose } from "../compose.ts";
import { approve, fromHex } from "../passkey.ts";
import { action, face, h, icons } from "../ui.ts";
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
/** The balance and its envelope. They move only when the money changed while the person was here. */
function money(balance: string) {
  const el = h("span", { "aria-hidden": "true" }, balance);
  const art = purse();
  const [from, to] = [before, Number(balance.replace(/[$,]/g, ""))];
  before = to;
  if (from === undefined || from === to || !Number.isFinite(to) || matchMedia("(prefers-reduced-motion: reduce)").matches) return { el, art };
  if (to > from) {
    art.querySelector(".newest")!.animate([{ transform: "translateY(-240px)", easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" }, { transform: "translateY(0)", offset: 0.55, easing: "ease-out" },
      { transform: "translateY(-22px)", offset: 0.75, easing: "ease-in" }, { transform: "translateY(0)" }], 750);
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - start) / 600, 1);
    el.textContent = t === 1 ? balance : `$${Math.round(from + (to - from) * (1 - (1 - t) ** 4)).toLocaleString("en-US")}`;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return { el, art };
}

/** "Today, 14:05", or the date for older payments. */
function when(seconds: number) {
  const d = new Date(seconds * 1000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return `${days === 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}
/** An address that may break only before its @, or a short form of a Stellar address. */
const named = (who: string) => {
  const [name, domain] = who.split("@");
  return domain ? [name!, h("wbr"), `@${domain}`] : [who.length > 40 ? `${who.slice(0, 6)}…${who.slice(-6)}` : who];
};

export const account: Page = async ({ config, redraw }) => {
  const a = await get<Account>("/account").catch(() => undefined);
  if (!a) before = undefined;
  if (!a) {
    return h("section", { class: "card door" }, purse(), h("h1", {}, "Sign in to see your account"), signInButton("Sign in", ""),
      h("p", { class: "row" }, h("a", { href: link("/open") }, "Open an account"), h("a", { href: link("/recover") }, "I lost my passkey")));
  }

  const amount = h("input", { name: "amount", inputmode: "decimal", autocomplete: "off", placeholder: "20", "aria-label": "Dollars" });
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
  const { el, art } = money(a.balance);
  const balance = h("h1", { class: "balance", "aria-label": `Balance ${a.balance}` }, el);
  // Longer numbers are written smaller, so they never reach the envelope.
  balance.style.setProperty("--n", String(a.balance.length));

  return h("div", { class: "account" },
    h("div", { class: "me" }, face(a.address), h("p", {}, a.address),
      h("button", { type: "button", class: "link", onclick: async () => { await post("/session/end"); go(link("/")); } }, "Sign out")),
    a.replacedAt !== null && h("section", { class: "card stack alarm", role: "alert" },
      h("h2", {}, "Someone asked to replace your passkey"),
      h("p", {}, `A new passkey takes over on ${new Date(a.replacedAt * 1000).toLocaleString()}. If this was not you, cancel it now and change your Gmail password.`),
      action("Cancel it", "Waiting for you…", async () => {
        const view = await get("/recovery");
        await post("/recovery", await approve(view, "cancel recovery", fromHex(view.passkey)));
        redraw();
      }, "danger")),
    h("div", { class: "account-main" },
      h("section", { class: "wallet" }, h("p", {}, "Your money"),
        balance,
        action("Add $50", "Adding…", async () => { await post("/account/add"); redraw(); }, "white"), art),
      h("form", { class: "card ask", onsubmit: write },
        h("h2", { class: "ask-line" }, "Send ", h("label", {}, "$", amount), " to ", h("label", {}, to)),
        people.length > 0 && h("div", { class: "again", role: "group", "aria-label": "People you paid" }, people.map((who) =>
          h("button", { type: "button", class: "chip", onclick: () => { to.value = who; error.textContent = ""; (amount.value ? to : amount).focus(); } }, face(who), h("span", { class: "name" }, who.split("@")[0]!)))),
        error,
        h("div", { class: "ask-end" }, h("button", { type: "submit" }, practice() ? "Put it in the mailbox" : "Write it in Gmail", icons.arrow()),
          h("p", { class: "small soft" }, "Nothing moves until you approve it with your passkey. A Stellar address works too.")))),
    h("div", { class: "account-side" },
      a.waiting.map((g) => h("section", { class: "gift" },
        h("p", {}, h("b", {}, g.amount), h("span", {}, `is waiting for ${g.to}`)),
        action("Take back", "Waiting for you…", async () => {
          const number = new Uint8Array(8);
          new DataView(number.buffer).setBigUint64(0, BigInt(g.number));
          await post(`/gifts/${g.number}`, await approve(await get(`/gifts/${g.number}`), "take back", number));
          redraw();
        }, "white"))),
      h("section", { class: "card" }, h("h2", {}, "Activity"),
        a.activity.length === 0 && h("p", { class: "soft none" }, "Your payments will show up here."),
        h("ul", { class: "list" }, a.activity.map((r) => h("li", { class: r.returned || cancelled(now, r) || r.status === "failed" ? "off" : "" }, h("a", { href: link(`/pay/${r.id}`) },
          face(r.who),
          h("span", { class: "who" }, h("b", {}, r.incoming ? "From " : "To ", ...named(r.who)), h("span", { class: r.status === "waiting" && !cancelled(now, r) ? "todo" : "" }, state(r))),
          h("span", { class: `amount${r.incoming ? " in" : ""}` }, r.incoming ? `+${r.amount}` : r.amount)))))),
      h("details", { class: "card code" }, h("summary", {}, "Recovery code"),
        h("p", { class: "small soft" }, "Keep it somewhere safe. It is the secret behind your private proofs, for using your money without this website."),
        h("p", { class: "mono" }, a.recoveryCode))));
};
