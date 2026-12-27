/** The top of the home page: one large email the visitor can change, and the receipt it prints. */
import { fingerprint, h, icons, lines, sum } from "./ui.ts";

const FACTS = [["5 seconds", "is typical, once you approve"], ["$0 in fees", "We pay what the network charges"], ["No new app", "for you or the person you pay"]] as const;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function hero(still: boolean, start: { text: string; href: string }, address: string) {
  const amount = h("input", { value: "20", inputmode: "numeric", maxlength: "4", autocomplete: "off", "aria-label": "Amount in dollars" });
  const name = h("input", { value: "joanne", maxlength: "14", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Gmail name" });
  const send = h("button", { type: "submit", class: "white big" }, "Send");
  const error = h("p", { class: "error", role: "alert" });
  const trail = ([["Signed by Gmail", icons.mail()], ["Approved by fingerprint", fingerprint()], ["Settled on Stellar", icons.done()]] as const)
    .map(([text, icon]) => h("li", {}, h("i", {}, icon), text));
  const total = h("p", { class: "slip-sum" });
  const to = h("span", {});
  const result = h("p", { class: "slip-end", role: "status" });

  // Fields as wide as their text, also where CSS cannot do it.
  const fit = (el: HTMLInputElement) => {
    if (!CSS.supports("field-sizing", "content")) el.style.width = `${Math.max(el.value.length, 1) + 0.6}ch`;
  };
  let touched = false;
  let busy = false;
  for (const el of [amount, name]) {
    fit(el);
    el.addEventListener("focus", () => { touched = true; });
    el.addEventListener("input", () => { error.textContent = ""; fit(el); });
  }

  const deliver = async () => {
    const who = name.value.trim().toLowerCase();
    if (busy) return;
    if (!/^\d{1,4}$/.test(amount.value) || !Number(amount.value)) return void (error.textContent = "Type an amount, like 20.");
    if (!/^[a-z0-9.]+$/.test(who)) return void (error.textContent = "Type a Gmail name, like joanne.");
    busy = true;
    send.disabled = true;
    const paid = `$${Number(amount.value).toLocaleString("en-US")}`;
    const pause = (ms: number) => (still ? Promise.resolve() : wait(ms));
    trail.forEach((li) => { li.className = ""; });
    slip.classList.remove("out");
    trail[0]!.className = "now";
    await pause(700);
    trail[0]!.className = "done";
    trail[1]!.className = "now";
    await pause(1300);
    trail[1]!.className = "done";
    trail[2]!.className = "now";
    await pause(600);
    trail[2]!.className = "done";
    total.replaceChildren(...sum(paid));
    to.textContent = `${who}@gmail.com`;
    result.replaceChildren(h("b", {}, `${who}@gmail.com got ${paid}`), h("a", { href: start.href }, "Try it for real"));
    slip.classList.add("out");
    send.disabled = false;
    send.textContent = "Send again";
    busy = false;
  };

  const slip = h("div", { class: "slip" },
    h("div", { class: "slip-paper" },
      h("p", { class: "slip-top" }, icons.logo(), "Receipt"), total,
      lines([["From", "maria@gmail.com"], ["To", to], ["Fee", "$0"]]), result));

  const node = h("section", { class: `hero${still ? "" : " wait"}` },
    h("div", { class: "hero-text" },
      h("h1", {}, "Send money from your Gmail"),
      h("p", { class: "lead" }, "Write one email and approve it with your fingerprint. Anyone with a Gmail address can be paid.")),
    h("form", { class: "mail", novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); touched = true; deliver(); } },
      h("p", { class: "mail-to" }, h("span", {}, "To"), address),
      h("div", { class: "mail-subject" }, h("span", {}, "Subject"),
        h("p", {}, "Send ", h("label", {}, "$", amount), " to ", h("label", {}, name, "@gmail.com"))),
      h("div", { class: "mail-end" }, send, error, h("ol", { class: "trail" }, trail))),
    h("div", { class: "hero-end" },
      h("div", { class: "hero-more" },
        h("div", { class: "row" }, h("a", { class: "button big", href: start.href }, start.text), h("a", { class: "button quiet big", href: start.href === "/practice" ? "#how" : "/practice" }, start.href === "/practice" ? "How it works" : "Try it without your Gmail")),
        h("ul", { class: "facts" }, FACTS.map(([what, why]) => h("li", {}, h("b", {}, what), h("span", {}, why))))),
      slip));

  /** Sends the first one by itself, unless the visitor is already typing. */
  const begin = async (page: AbortSignal) => {
    if (!still) await wait(1700);
    if (!touched && !page.aborted) await deliver();
  };
  return { node, begin };
}
