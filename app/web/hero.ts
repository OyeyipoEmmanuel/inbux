/** The top of the home page: one large email the visitor can change, and the receipt it prints. */
import { fingerprint, h, icons, lines, sum } from "./ui.ts";

const FACTS = [["5 seconds", "is typical, once you approve"], ["$0 in fees", "We pay what the network charges"], ["No new app", "for you or the person you pay"]] as const;
/** The two ways to pay: how the email reads, and what happens after it is sent. */
const WAYS = [
  { label: "Send now", verb: "Send ", word: " to ", colon: "", end: "", usual: "20", last: ["Fee", "$0"], pauses: [700, 1300, 600],
    trail: [["Signed by Gmail", icons.mail], ["Approved by fingerprint", fingerprint], ["Settled on Stellar", icons.done]] },
  { label: "Pay when it’s done", verb: "Hold ", word: " for ", colon: ":", end: " logo", usual: "200", last: ["For", "logo"], pauses: [1100, 1500, 900],
    trail: [["Money locked", icons.lock], ["They reply “Done”", icons.mail], ["You approve, they’re paid", fingerprint]] },
] as const;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function hero(still: boolean, start: { text: string; href: string }, address: string) {
  const amount = h("input", { value: "20", inputmode: "numeric", maxlength: "4", autocomplete: "off", "aria-label": "Amount in dollars" });
  const name = h("input", { value: "joanne", maxlength: "14", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Gmail name" });
  const send = h("button", { type: "submit", class: "white big" }, "Send");
  const error = h("p", { class: "error", role: "alert" });
  const trails = WAYS.map((w) => w.trail.map(([text, icon]) => h("li", {}, h("i", {}, icon()), text)));
  const road = h("ol", { class: "trail" });
  const [verb, word, colon, end] = [h("span", {}), h("span", {}), h("span", {}), h("span", {})];
  const total = h("p", { class: "slip-sum" });
  const to = h("span", {});
  const [lastName, last] = [h("span", {}), h("span", {})];
  const result = h("p", { class: "slip-end", role: "status" });

  // Fields as wide as their text, also where CSS cannot do it.
  const fit = (el: HTMLInputElement) => {
    if (!CSS.supports("field-sizing", "content")) el.style.width = `${Math.max(el.value.length, 1) + 0.6}ch`;
  };
  let touched = false;
  let busy = false;
  let way = 0;
  /** Counts the emails shown, so that choosing the other way stops the one before it. */
  let run = 0;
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
    const mine = ++run;
    const { pauses, last: [what, value] } = WAYS[way]!;
    const trail = trails[way]!;
    const paid = `$${Number(amount.value).toLocaleString("en-US")}`;
    const pause = (ms: number) => (still ? Promise.resolve() : wait(ms));
    trail.forEach((li) => { li.className = ""; });
    slip.classList.remove("out");
    for (const [i, li] of trail.entries()) {
      li.className = "now";
      await pause(pauses[i]!);
      if (mine !== run) return;
      li.className = "done";
    }
    total.replaceChildren(...sum(paid));
    to.textContent = `${who}@gmail.com`;
    lastName.textContent = what;
    last.textContent = value;
    result.replaceChildren(h("b", {}, `${who}@gmail.com got ${paid}`), h("a", { href: start.href }, "Try it for real"));
    slip.classList.add("out");
    send.disabled = false;
    send.textContent = "Send again";
    busy = false;
  };

  const tabs = WAYS.map(({ label }, i) => h("button", { type: "button", onclick: () => { touched = true; choose(i); deliver(); } }, label));
  const choose = (next: number) => {
    if (amount.value === WAYS[way]!.usual) amount.value = WAYS[next]!.usual;
    way = next;
    fit(amount);
    run++;
    busy = false;
    error.textContent = "";
    send.disabled = false;
    send.textContent = "Send";
    slip.classList.remove("out");
    tabs.forEach((b, i) => b.setAttribute("aria-pressed", String(i === way)));
    mail.classList.toggle("deal", way === 1);
    [verb.textContent, word.textContent, colon.textContent, end.textContent] = [WAYS[way]!.verb, WAYS[way]!.word, WAYS[way]!.colon, WAYS[way]!.end];
    road.replaceChildren(...trails[way]!);
  };

  const slip = h("div", { class: "slip" },
    h("div", { class: "slip-paper" },
      h("p", { class: "slip-top" }, icons.logo(), "Receipt"), total,
      lines([["From", "maria@gmail.com"], ["To", to], [lastName, last]]), result));
  const mail = h("form", { class: "mail", novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); touched = true; deliver(); } },
    h("div", { class: "mail-top" }, h("p", { class: "mail-to" }, h("span", {}, "To"), address),
      h("div", { class: "modes", role: "group", "aria-label": "How to pay" }, tabs)),
    h("div", { class: "mail-subject" }, h("span", {}, "Subject"),
      h("p", {}, verb, h("label", {}, "$", amount), word, h("span", { class: "whom" }, h("label", {}, name, "@gmail.com"), colon), end)),
    h("div", { class: "mail-end" }, send, error, road));
  choose(0);

  const node = h("section", { class: `hero${still ? "" : " wait"}` },
    h("div", { class: "hero-text" },
      h("h1", {}, "Send money from your Gmail"),
      h("p", { class: "lead" }, "Pay anyone with a Gmail address, or lock the money until their work is done. One email, approved with your fingerprint.")),
    mail,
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
