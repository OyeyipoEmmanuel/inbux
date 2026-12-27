/** Telling someone that money was sent to them, in the payer's own words and app. */
import { practice } from "./api.ts";
import { h } from "./ui.ts";

const touch = matchMedia("(pointer: coarse)");

/** A message for the person who was paid. The device lets the payer pick the app and the person. */
export function tell({ to, amount, waiting }: { to: string; amount: string; waiting: boolean }) {
  // The practice friend is not a real person, and a Stellar address has no inbox to miss.
  if (practice() || !to.includes("@")) return;
  const text = `I sent you ${amount} on Inbux (test dollars). ${waiting ? `Open an account with ${to} to get it: ${location.origin}` : `It's already in your account: ${location.origin}/account`}`;

  const said = h("span", { class: "small soft", role: "status" });
  const copy = () => navigator.clipboard.writeText(text).then(() => { said.textContent = "Copied"; }, () => { said.textContent = text; });
  const share = () => navigator.share({ text }).catch((e: Error) => {
    // Closing the menu is not a problem. Anything else is, so the message is copied instead.
    if (e.name !== "AbortError") return copy();
  });
  const shares = "share" in navigator;
  return h("div", { class: "stack tight tell" },
    h("p", { class: "small soft" }, "We emailed them, but it can land in spam. A text or chat message works best."),
    h("div", { class: "row" },
      shares && h("button", { type: "button", onclick: share }, "Let them know"),
      // Share menus on phones can copy already.
      (!shares || !touch.matches) && h("button", { type: "button", class: shares ? "quiet" : "", onclick: copy }, "Copy message"),
      said));
}
