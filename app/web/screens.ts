/** A phone and what it shows: small copies of the real pages, for the home page. */
import { face, fingerprint, h, icons, lines, sum, type Child } from "./ui.ts";

export const phone = (...screens: Child[]) =>
  h("div", { class: "phone", "aria-hidden": "true" },
    h("div", { class: "glass" }, h("p", { class: "clock" }, "9:41", h("i", {})), screens));

/** The account page on a phone, with the sheet that asks for the passkey. */
export function wallet(balance: string, activity: [who: string, when: string, amount: string][]) {
  const total = h("p", { class: "total" }, sum(balance));
  const ask = h("p", { class: "ask-sum" });
  const to = h("span", {});
  const node = h("div", { class: "screen app" },
    h("div", { class: "app-top" }, face("maria"), h("b", {}, "maria@gmail.com")),
    h("div", { class: "app-card" }, h("span", {}, "Balance"), total),
    h("b", { class: "app-title" }, "Activity"),
    h("div", { class: "app-list" }, activity.map(([who, when, amount]) =>
      h("div", {}, face(who), h("p", {}, h("b", {}, who), h("span", {}, when)), h("b", { class: amount.startsWith("+") ? "in" : "" }, amount)))),
    h("div", { class: "sheet" },
      h("div", { class: "sheet-ask" }, h("span", { class: "sheet-title" }, "Approve payment"), ask, lines([["To", to], ["Fee", "$0"]]),
        h("div", { class: "touch" }, fingerprint("ghost"), fingerprint())),
      h("div", { class: "sheet-ok" }, h("span", { class: "tick" }, icons.done()), h("b", {}, "Payment sent"))));
  return { node, total, ask, to };
}
