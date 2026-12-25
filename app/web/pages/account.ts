import { get, link, post, practice } from "../api.ts";
import { go, type Page } from "../app.ts";
import { compose } from "../compose.ts";
import { approve, fromHex } from "../passkey.ts";
import { action, h, rings } from "../ui.ts";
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
/** The balance. It counts only when it changed while the person was here. */
function rolling(balance: string) {
  const el = h("span", { "aria-hidden": "true" }, balance);
  const [from, to] = [before, Number(balance.replace(/[$,]/g, ""))];
  before = to;
  if (from === undefined || from === to || !Number.isFinite(to) || matchMedia("(prefers-reduced-motion: reduce)").matches) return el;
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - start) / 600, 1);
    el.textContent = t === 1 ? balance : `$${Math.round(from + (to - from) * (1 - (1 - t) ** 4)).toLocaleString("en-US")}`;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return el;
}

export const account: Page = async ({ config, redraw }) => {
  const a = await get<Account>("/account").catch(() => undefined);
  if (!a) before = undefined;
  if (!a) return h("div", { class: "stack narrow" }, h("h1", {}, "Sign in to see your account"), signInButton("Sign in", ""),
    h("p", { class: "small" }, h("a", { href: link("/recover") }, "I lost my passkey")));

  const amount = h("input", { name: "amount", inputmode: "decimal", autocomplete: "off", placeholder: "20" });
  const to = h("input", { name: "to", autocomplete: "off", placeholder: "name@gmail.com or a Stellar address" });
  const error = h("p", { class: "error", role: "alert" });
  const write = (e: Event) => {
    e.preventDefault();
    const [n, who] = [amount.value.trim().replace(/^\$/, ""), to.value.trim()];
    const known = /^[^@\s]+@gmail\.com$/i.test(who) || /^(?:[GC][A-Z2-7]{55}|M[A-Z2-7]{68})$/i.test(who);
    error.textContent = !/^\d+(\.\d{1,7})?$/.test(n) || Number(n) === 0 ? "Enter an amount, like 20 or 20.50."
      : !known ? "Enter a Gmail address or a Stellar address." : "";
    if (!error.textContent) compose(config.address, `Send ${n} USDC to ${who}`, a.address);
  };
  const cancelled = (now: number, r: Account["activity"][number]) => r.status === "waiting" && now > r.time + 3600;
  const now = Date.now() / 1000;

  return h("div", { class: "stack narrow" },
    h("div", { class: "row between" }, h("p", { class: "soft" }, a.address),
      h("button", { type: "button", class: "link", onclick: async () => { await post("/session/end"); go(link("/")); } }, "Sign out")),
    a.replacedAt !== null && h("section", { class: "card stack", role: "alert" },
      h("h2", {}, "Someone asked to replace your passkey"),
      h("p", {}, `A new passkey takes over on ${new Date(a.replacedAt * 1000).toLocaleString()}. If this was not you, cancel it now and change your Gmail password.`),
      action("Cancel it", "Waiting for you…", async () => {
        const view = await get("/recovery");
        await post("/recovery", await approve(view, "cancel recovery", fromHex(view.passkey)));
        redraw();
      }, "danger")),
    h("section", { class: "wallet" }, rings(), h("p", {}, "Your money"),
      h("h1", { class: "balance", "aria-label": `Balance ${a.balance}` }, rolling(a.balance)),
      action("Add $50 in test dollars", "Adding…", async () => { await post("/account/add"); redraw(); }, "white")),
    h("section", { class: "card stack" }, h("h2", {}, "Send money"),
      h("form", { class: "send-form", onsubmit: write },
        h("label", {}, "Dollars", amount), h("label", {}, "To", to), error,
        h("button", { type: "submit" }, practice() ? "Put it in the mailbox" : "Write it in Gmail")),
      h("p", { class: "small soft" }, "You send the email yourself, then approve it with your passkey.")),
    a.waiting.length > 0 && h("section", {}, h("h2", {}, "Waiting to be collected"),
      h("ul", { class: "list" }, a.waiting.map((g) => h("li", {}, h("div", {}, h("span", {}, `${g.amount} for ${g.to}`),
        action("Take back", "Waiting for you…", async () => {
          const number = new Uint8Array(8);
          new DataView(number.buffer).setBigUint64(0, BigInt(g.number));
          await post(`/gifts/${g.number}`, await approve(await get(`/gifts/${g.number}`), "take back", number));
          redraw();
        }, "link")))))),
    h("section", {}, h("h2", {}, "Activity"),
      a.activity.length === 0 && h("p", { class: "soft" }, "Your payments will show up here."),
      h("ul", { class: "list" }, a.activity.map((r) => h("li", {}, h("a", { href: link(`/pay/${r.id}`) },
        h("span", {}, r.incoming ? `From ${r.who}` : `To ${r.who}`),
        h("span", { class: `amount${r.incoming ? " in" : ""}` }, r.incoming ? `+${r.amount}` : r.amount),
        h("span", { class: "small soft" }, r.returned ? "You took it back" : cancelled(now, r) ? "Expired, not sent" : r.status === "waiting" ? "Needs your approval" : STATUS[r.status] ?? new Date(r.time * 1000).toLocaleString())))))),
    h("details", {}, h("summary", {}, "Recovery code"),
      h("p", { class: "small soft" }, "Keep it somewhere safe. It is the secret behind your private proofs, for using your money without this website."),
      h("p", { class: "mono" }, a.recoveryCode)));
};
