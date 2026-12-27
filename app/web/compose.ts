/** Prepares an email for the person to send: in Gmail, or in the practice mailbox. */
import { practice } from "./api.ts";
import { draft } from "./mailbox.ts";
import { h } from "./ui.ts";

const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const android = /android/i.test(navigator.userAgent);

/** When the person came back from Gmail. Zero while they are there, undefined before they went. */
let back: number | undefined;
const look = () => {
  const here = !document.hidden && document.hasFocus();
  if (!here) back = 0;
  else if (back === 0) back = Date.now();
};
for (const event of ["blur", "focus"]) addEventListener(event, look);
document.addEventListener("visibilitychange", look);

/** The end of a mail link: the subject, and the text if there is one. */
const filled = (subject: string, body?: string) => `subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ""}`;
const mailto = (address: string, subject: string, body?: string) => `mailto:${address}?${filled(subject, body)}`;

export function compose(address: string, subject: string, from?: string, body?: string) {
  if (practice()) return draft(subject);
  back = undefined;
  // Phones have a Gmail app, and only these links carry the subject into it.
  if (ios) location.href = `googlegmail:///co?to=${address}&${filled(subject, body)}`;
  else if (android) location.href = mailto(address, subject, body);
  else {
    // Google does not let Gmail live inside another page, so it gets a small window next to ours.
    const query = new URLSearchParams({ view: "cm", fs: "1", tf: "cm", to: address, su: subject, ...(body && { body }), ...(from && { authuser: from }) });
    const [width, height] = [Math.min(640, screen.availWidth), Math.min(640, screen.availHeight)];
    const [left, top] = [Math.max(0, screenX + outerWidth - width - 24), Math.max(0, screenY + 96)];
    window.open(`https://mail.google.com/mail/?${query}`, "_blank", `popup,noopener,width=${width},height=${height},left=${left},top=${top}`);
  }
}

/** For phones on which the Gmail app does not open. */
export function otherWay(address: string, subject: string): { label: string; run: (e: Event) => void } | undefined {
  if (practice()) return;
  if (ios) return { label: "Use my mail app", run: () => { location.href = mailto(address, subject); } };
  if (android) return { label: "Copy the subject", run: async ({ currentTarget: button }) => { await navigator.clipboard.writeText(subject); (button as HTMLElement).textContent = "Copied"; } };
}

/** After a payment: a message in the payer's own name, which a spam filter trusts more than ours. */
export function tell({ from, to, amount, waiting }: { from: string; to: string; amount: string; waiting: boolean }) {
  // Nobody reads the practice friend's mail, and a Stellar address has none.
  if (practice() || !to.includes("@")) return;
  const text = `I sent you ${amount} in test dollars with Inbux. ${waiting ? `Open an account with ${to} to get it: ${location.origin}` : `It is in your account: ${location.origin}/account`}`;
  return h("div", { class: "stack tight tell" },
    h("p", { class: "small soft" }, "We emailed them, but it can land in spam. They are more likely to see a message from you."),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => compose(to, `I sent you ${amount}`, from, text) }, "Let them know"),
      h("a", { class: "button quiet", href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: "_blank", rel: "noreferrer" }, "WhatsApp")));
}

/** What to say until the email arrives. */
export function waiting(from: string): { title: string; text: string } {
  if (practice()) return { title: "Waiting for your email", text: "Press Send in the practice mailbox. This moves on by itself." };
  if (!back) return { title: "Waiting for your email", text: `Press Send in Gmail, from ${from}. This moves on by itself.` };
  return Date.now() - back < 40_000
    ? { title: "Looking for your email", text: "It shows up here a few seconds after you press Send." }
    : { title: "Nothing has arrived yet", text: `Check that you pressed Send, from ${from}, with the subject unchanged.` };
}
