import { box, get, link, post, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { go } from "../app.ts";
import { compose } from "../compose.ts";
import { create, signIn } from "../passkey.ts";
import { action, h, icons, lines, repeat } from "../ui.ts";

export function signInButton(label = "Sign in", style = "quiet") {
  return action(label, "Waiting for you…", async () => {
    const { challenge } = await post("/challenge");
    await post("/session", await signIn(challenge));
    go(link("/account"));
  }, style);
}

interface Started { subject: string; address: string }
type Kind = "open" | "recover";
interface Progress { open: boolean; recovering: boolean; readyAt: number | null; active: boolean }

export const wait = (seconds: number) => (seconds >= 86400 ? `${Math.round(seconds / 86400)} days` : `${Math.round(seconds / 60)} minutes`);

const FIRST = {
  open: {
    title: "First, your fingerprint",
    text: () => "A passkey approves every payment. It uses your fingerprint, face or device PIN, and it stays on your device. Someone who gets into your Gmail still cannot approve a payment.",
    note: "Already have an account? Go back and choose Sign in.",
  },
  recover: {
    title: "Lost your passkey?",
    text: (delay: number) => `Make a new one here, then prove the account is yours with one email. The new passkey takes over after ${wait(delay)}. The wait gives you time to stop anyone who gets into your Gmail and tries this.`,
    note: "Still have the old passkey? Then you do not need this. Until the wait is over, the old one can cancel it.",
  },
};

const STEPS = ["Passkey", "Email", "Done"];
/** Where the person is in the three steps. */
const progress = (at: number) =>
  h("ol", { class: "progress" }, STEPS.map((s, i) => h("li", { class: i < at ? "done" : i === at ? "now" : "", ...(i === at && { "aria-current": "step" }) }, h("i", { "aria-hidden": "true" }, i < at ? icons.done() : `${i + 1}`), s)));

/** A passkey first, then one email that names it. */
const steps = (kind: Kind): Page => ({ config, page, redraw }) => {
  if (!config.open) {
    return h("div", { class: "card sheet-page stack" }, h("h1", {}, "Real email is not connected yet"),
      h("p", { class: "soft" }, "You can still try everything with a practice mailbox. The payments on Stellar are the same."),
      h("a", { class: "button wide", href: "/practice" }, "Open practice mode"));
  }
  const key = `${kind}${practice() ? "-practice" : ""}`;
  const saved = sessionStorage.getItem(key);
  if (!saved) {
    const input = h("input", { type: "email", name: "email", autocomplete: "email", placeholder: "name@gmail.com" });
    const start = action(kind === "open" ? "Create my passkey" : "Create a new passkey", "Waiting for you…", async () => {
      const address = practice() ? (await get(`/box/${box()}`)).you : input.value.trim().toLowerCase();
      if (!/^[^@\s]+@gmail\.com$/.test(address)) throw new Error("Please enter a Gmail address.");
      const subject = (await post(`/passkeys`, await create(address)))[kind];
      sessionStorage.setItem(key, JSON.stringify({ subject, address }));
      redraw();
      if (practice()) compose(config.address, subject);
    }, "wide");
    const { title, text, note } = FIRST[kind];
    return h("div", { class: "card sheet-page stack" }, progress(0), h("h1", {}, title), h("p", { class: "soft" }, text(config.delay)),
      !practice() && h("label", {}, "Your Gmail address", input), start, h("p", { class: "small soft" }, note));
  }

  const { subject, address } = JSON.parse(saved) as Started;
  const forget = () => sessionStorage.removeItem(key);
  const title = h("h1", {}, "Now send one email");
  const top = h("div", {}, progress(1));
  const status = h("p", { role: "status", class: "live-status" }, "Waiting for your email. This usually takes less than a minute after you send it.");
  const next = h("div", {});
  const body = h("div", { class: "stack" },
    h("p", { class: "soft" }, "It proves the address is yours. Please send it exactly as it is: the code belongs to your new passkey."),
    lines([["To", config.address], ["Subject", h("span", { class: "mono" }, subject)]]),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => compose(config.address, subject, address) }, practice() ? "Put it in the mailbox" : "Write it in Gmail"),
      h("button", { type: "button", class: "quiet", onclick: () => { forget(); redraw(); } }, "Start again")));
  const finish = (heading: string, text: string) => {
    forget();
    top.replaceChildren(progress(3));
    title.textContent = heading;
    body.replaceChildren(h("p", {}, text));
    status.remove();
    next.replaceChildren(signInButton("See my account", ""));
  };

  repeat(page, async () => {
    const p = await get<Progress>(`/passkeys/${subject.slice(-32)}`);
    if (kind === "open" && p.open) {
      finish("Your account is open", "We added $50 so you can try it. Sign in with your new passkey to see it.");
      return null;
    }
    if (kind === "recover" && p.recovering) {
      if (p.active) {
        finish("Your new passkey is ready", "It now approves your payments. The old one no longer works.");
        return null;
      }
      if (!p.readyAt) {
        forget();
        title.textContent = "This was cancelled";
        body.replaceChildren(h("p", {}, "The current passkey stopped it. Nothing has changed."));
        status.remove();
        return null;
      }
      title.textContent = "Your new passkey is waiting";
      body.replaceChildren(h("p", {}, `It takes over on ${new Date(p.readyAt * 1000).toLocaleString()}. You can close this page: we will email you.`));
      status.textContent = "Until then, the old passkey can cancel this.";
      return 3000;
    }
    return 1500;
  });
  return h("div", { class: "card sheet-page stack" }, top, title, body, status, next);
};
export const open = steps("open");
export const recover = steps("recover");
