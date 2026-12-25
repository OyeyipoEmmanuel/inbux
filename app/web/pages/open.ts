import { box, get, link, post, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { go } from "../app.ts";
import { compose } from "../compose.ts";
import { create, signIn } from "../passkey.ts";
import { action, h, repeat } from "../ui.ts";

export function signInButton(label = "Sign in", style = "quiet") {
  return action(label, "Waiting for you…", async () => {
    const { challenge } = await post("/challenge");
    await post("/session", await signIn(challenge));
    go(link("/account"));
  }, style);
}

interface Started { subject: string; address: string }
const KEY = () => (practice() ? "opening-practice" : "opening");

/** Opening an account: a passkey first, then one email that names it. */
export const open: Page = ({ config, page, redraw }) => {
  if (!config.open) {
    return h("div", { class: "stack narrow" }, h("h1", {}, "Real email is not connected yet"),
      h("p", {}, "You can try everything in ", h("a", { href: "/practice" }, "practice mode"), "."));
  }
  const saved = sessionStorage.getItem(KEY());
  if (!saved) {
    const input = h("input", { type: "email", name: "email", autocomplete: "email", placeholder: "name@gmail.com" });
    const start = action("Create my passkey", "Waiting for you…", async () => {
      const address = practice() ? (await get(`/box/${box()}`)).you : input.value.trim().toLowerCase();
      if (!/^[^@\s]+@gmail\.com$/.test(address)) throw new Error("Please enter a Gmail address.");
      const made = await create(address);
      const { open: subject } = await post("/passkeys", made);
      sessionStorage.setItem(KEY(), JSON.stringify({ subject, address }));
      redraw();
      if (practice()) compose(config.address, subject);
    });
    return h("div", { class: "stack narrow" },
      h("h1", {}, "First, your fingerprint"),
      h("p", {}, "A passkey approves every payment. It uses your fingerprint, face or device PIN, and it stays on your device. Someone who gets into your Gmail still cannot spend your money."),
      !practice() && h("label", {}, "Your Gmail address", input), start,
      h("p", { class: "small soft" }, "Already have an account? Go back and choose Sign in."));
  }

  const { subject, address } = JSON.parse(saved) as Started;
  const waiting = h("p", { role: "status", class: "soft" }, "Waiting for your email. This takes about 20 seconds after you send it.");
  const next = h("div", {});
  repeat(page, async () => {
    if (!(await get(`/passkeys/${subject.slice(-32)}`)).open) return 1500;
    sessionStorage.removeItem(KEY());
    title.textContent = "Your account is open";
    body.replaceChildren(h("p", {}, "We added $50 in test dollars so you can try it. Sign in with your new passkey to see it."));
    waiting.remove();
    next.replaceChildren(signInButton("See my account", ""));
    return null;
  });
  const title = h("h1", {}, "Now send one email");
  const body = h("div", { class: "stack" },
    h("p", {}, "It proves the address is yours. Please send it exactly as it is: the code belongs to your new passkey."),
    h("dl", { class: "card stack tight" },
      h("div", {}, h("dt", { class: "small soft" }, "To"), h("dd", {}, config.address)),
      h("div", {}, h("dt", { class: "small soft" }, "Subject"), h("dd", { class: "mono" }, subject))),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => compose(config.address, subject, address) }, practice() ? "Put it in the mailbox" : "Write it in Gmail"),
      h("button", { type: "button", class: "quiet", onclick: () => { sessionStorage.removeItem(KEY()); redraw(); } }, "Start again")));
  return h("div", { class: "stack narrow" }, title, body, waiting, next);
};
