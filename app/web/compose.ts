/** Prepares an email for the person to send: in Gmail, or in the practice mailbox. */
import { practice } from "./api.ts";
import { draft } from "./mailbox.ts";

// Asked of the browser itself: some computers carry a phone's name, from an extension or a test setting.
const ios = CSS.supports("-webkit-touch-callout", "none");
const android = /android/i.test(navigator.userAgent) && !/^(win|mac)/i.test(navigator.platform);

/** When the person came back from Gmail. Zero while they are there, undefined before they went. */
let back: number | undefined;
const look = () => {
  const here = !document.hidden && document.hasFocus();
  if (!here) back = 0;
  else if (back === 0) back = Date.now();
};
for (const event of ["blur", "focus"]) addEventListener(event, look);
document.addEventListener("visibilitychange", look);

/** What else the email carries: who gets a copy, and a word to them. */
export interface More { cc: string; body: string }
const extra = (more?: More) => (more ? `&cc=${encodeURIComponent(more.cc)}&body=${encodeURIComponent(more.body)}` : "");
const mailto = (address: string, subject: string, more?: More) => `mailto:${address}?subject=${encodeURIComponent(subject)}${extra(more)}`;

export function compose(address: string, subject: string, from?: string, more?: More) {
  if (practice()) return draft(subject);
  back = undefined;
  // Phones have a Gmail app, and only these links carry the subject into it.
  if (ios) location.href = `googlegmail:///co?to=${address}&subject=${encodeURIComponent(subject)}${extra(more)}`;
  else if (android) location.href = mailto(address, subject, more);
  else {
    // Google does not let Gmail live inside another page, so it gets a small window next to ours.
    const query = new URLSearchParams({ view: "cm", fs: "1", tf: "cm", to: address, su: subject, ...more, ...(from && { authuser: from }) });
    const [width, height] = [Math.min(640, screen.availWidth), Math.min(640, screen.availHeight)];
    const [left, top] = [Math.max(0, screenX + outerWidth - width - 24), Math.max(0, screenY + 96)];
    window.open(`https://mail.google.com/mail/?${query}`, "_blank", `popup,noopener,width=${width},height=${height},left=${left},top=${top}`);
  }
}

/** For phones on which the Gmail app does not open. */
export function otherWay(address: string, subject: string, more?: More): { label: string; run: (e: Event) => void } | undefined {
  if (practice()) return;
  if (ios) return { label: "Use my mail app", run: () => { location.href = mailto(address, subject, more); } };
  if (android) return { label: "Copy the subject", run: async ({ currentTarget: button }) => { await navigator.clipboard.writeText(subject); (button as HTMLElement).textContent = "Copied"; } };
}

/** What to say until the email arrives. */
export function waiting(from: string): { title: string; text: string } {
  if (practice()) return { title: "Waiting for your email", text: "Press Send in the practice mailbox. This moves on by itself." };
  if (!back) return { title: "Waiting for your email", text: `Press Send in Gmail, from ${from}. This moves on by itself.` };
  return Date.now() - back < 40_000
    ? { title: "Looking for your email", text: "It shows up here a few seconds after you press Send." }
    : { title: "Nothing has arrived yet", text: `Check that you pressed Send, from ${from}, with the subject unchanged.` };
}
