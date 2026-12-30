import { box, get, link, post, practice, zone } from "../api.ts";
import type { Page } from "../app.ts";
import { go } from "../app.ts";
import { compose, otherWay, waiting } from "../compose.ts";
import { journey } from "../journey.ts";
import { create, signIn } from "../passkey.ts";
import { action, h, icons, lines, repeat } from "../ui.ts";

export function signInButton(label = "Sign in", style = "quiet") {
  return action(label, "Waiting for you…", async () => {
    const { challenge } = await post("/challenge");
    await post("/session", { ...(await signIn(challenge)), zone: zone() });
    go(link("/account"));
  }, style);
}

interface Started { subject: string; address: string; sent?: number }
type Kind = "open" | "recover";
interface Progress { open: boolean; recovering: boolean; readyAt: number | null; active: boolean; email: { status: string; error: string | null } | null }

export const wait = (seconds: number) => (seconds >= 86400 ? `${Math.round(seconds / 86400)} days` : `${Math.round(seconds / 60)} minutes`);

const FIRST = {
  open: {
    title: "First, your fingerprint",
    text: () => "A passkey approves every payment. It uses your fingerprint, face or device PIN, and it stays on your device. Someone who gets into your Gmail still cannot approve a payment.",
    note: () => ["Already have an account? ", h("a", { href: link("/account") }, "Sign in"), ".", !practice() && [" No Gmail, or rather not use yours? ", h("a", { href: "/practice" }, "Try practice mode"), "."]],
  },
  recover: {
    title: "Lost your passkey?",
    text: (delay: number) => `Make a new one here, then prove the account is yours with one email. The new passkey takes over after ${wait(delay)}. The wait gives you time to stop anyone who gets into your Gmail and tries this.`,
    note: () => ["Still have the old passkey? Then you do not need this. Until the wait is over, the old one can cancel it."],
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
      if (!/^[^@\s]+@gmail\.com$/.test(address)) throw new Error("Please enter a Gmail address. Only Gmail works for now.");
      const subject = (await post(`/passkeys`, { ...(await create(address)), zone: zone() }))[kind];
      sessionStorage.setItem(key, JSON.stringify({ subject, address }));
      redraw();
      if (practice()) compose(config.address, subject);
    }, "wide");
    const { title, text, note } = FIRST[kind];
    return h("div", { class: "card sheet-page stack" }, progress(0), h("h1", {}, title), h("p", { class: "soft" }, text(config.delay)),
      !practice() && h("label", {}, "Your Gmail address", input), start, h("p", { class: "small soft" }, ...note()));
  }

  const started = JSON.parse(saved) as Started;
  const { subject, address } = started;
  const forget = () => sessionStorage.removeItem(key);
  const again = (label = "Start again") => h("button", { type: "button", class: "quiet", onclick: () => { forget(); redraw(); } }, label);
  const write = () => {
    compose(config.address, subject, address);
    // In practice mode the email is sent from this very page, so the instructions stay.
    if (practice()) return;
    sessionStorage.setItem(key, JSON.stringify(Object.assign(started, { sent: Date.now() })));
    follow(null);
  };
  const other = otherWay(config.address, subject);
  const top = h("div", {}, progress(1));
  const root = h("div", { class: "card sheet-page stack" }, top,
    h("h1", {}, "Now send one email"),
    h("p", { class: "soft" }, "It proves the address is yours. Please send it exactly as it is: the code belongs to your new passkey."),
    lines([["To", config.address], ["Subject", h("span", { class: "mono" }, subject)]]),
    h("div", { class: "row" }, h("button", { type: "button", onclick: write }, practice() ? "Put it in the mailbox" : "Write it in Gmail"), again()));

  const { node, show } = journey("h1");
  const track = (view: Parameters<typeof show>[0]) => {
    if (!node.isConnected) root.replaceChildren(top, node);
    show(view);
  };
  const last = kind === "open" ? "Account opened on Stellar" : "Request recorded on Stellar";
  const stages = ["Email received", "Private proof made", last];
  const follow = (email: Progress["email"]) => {
    if (email?.status === "failed") track({ state: "bad", title: "That did not work", text: email.error ?? "Please try again.", end: () => again() });
    else if (email?.status === "sending") {
      track({ state: "busy", title: kind === "open" ? "Opening your account" : "Recording your request", text: "Stellar is confirming it. A few more seconds.", steps: stages, over: 2 });
    } else if (email) {
      track({ state: "busy", title: "We got your email", text: "Now we are making a private proof, so your address never appears on Stellar. This takes about 20 seconds.", steps: stages, over: 1 });
    } else if (started.sent) {
      track({
        state: "busy", ...waiting(address), steps: stages,
        end: () => h("div", { class: "row" }, h("button", { type: "button", class: "quiet", onclick: write }, "Write it again"),
          other && h("button", { type: "button", class: "quiet", onclick: other.run }, other.label), again()),
      });
    }
  };
  const finish = (title: string, text: string) => {
    forget();
    top.replaceChildren(progress(3));
    track({ state: "done", title, text, end: () => signInButton("See my account", "wide") });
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
        track({ state: "bad", title: "This was cancelled", text: "The current passkey stopped it. Nothing has changed." });
        return null;
      }
      track({
        state: "busy", title: "Your new passkey is waiting",
        text: `It takes over on ${new Date(p.readyAt * 1000).toLocaleString()}. Until then, the old passkey can cancel this. You can close this page: we will email you.`,
      });
      return 3000;
    }
    follow(p.email);
    return 1000;
  }, () => !!started.sent);
  return root;
};
export const open = steps("open");
export const recover = steps("recover");
