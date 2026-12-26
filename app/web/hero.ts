/** The top of the home page: an email the visitor can change, and the phone that approves it. */
import { phone, wallet } from "./screens.ts";
import { h, icons, sum } from "./ui.ts";

const BALANCE = 12480.5;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const written = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

export function hero(still: boolean, start: { text: string; href: string }, address: string) {
  const amount = h("input", { value: "20", inputmode: "numeric", maxlength: "4", autocomplete: "off", "aria-label": "Amount in dollars" });
  const name = h("input", { value: "joanne", maxlength: "14", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Gmail name" });
  const send = h("button", { type: "submit", class: "blue" }, "Send");
  const error = h("p", { class: "error", role: "alert" });
  const app = wallet(written(BALANCE), [["tunde", "Rent", "$450"], ["kofi", "Logo design", "+$280"], ["ada", "Concert ticket", "$65"]]);
  const trail = ["Signed by Gmail", "Approved with a passkey", "Settled on Stellar"].map((t) => h("li", {}, h("i", {}, icons.done()), t));
  const toast = h("p", { class: "toast", role: "status" });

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
    const paid = Number(amount.value);
    const pause = (ms: number) => (still ? Promise.resolve() : wait(ms));
    trail.forEach((li) => li.classList.remove("done"));
    app.total.replaceChildren(...sum(written(BALANCE)));
    app.ask.replaceChildren(...sum(written(paid)));
    app.to.textContent = `${who}@gmail.com`;
    stage.dataset.at = "mail";
    await pause(650);
    trail[0]!.classList.add("done");
    stage.dataset.at = "ask";
    await pause(1700);
    trail[1]!.classList.add("done");
    stage.dataset.at = "sent";
    await pause(1100);
    trail[2]!.classList.add("done");
    app.total.replaceChildren(...sum(written(BALANCE - paid)));
    toast.replaceChildren(h("span", { class: "tick" }, icons.done()),
      h("span", {}, h("b", {}, `${who}@gmail.com got $${paid.toLocaleString("en-US")}`), h("a", { href: start.href }, "Try it for real")));
    stage.dataset.at = "done";
    send.disabled = false;
    send.textContent = "Send again";
    busy = false;
  };

  const stage = h("div", { class: "stage", "data-at": "idle" },
    h("div", { class: "stage-left" },
      h("form", { class: "compose", novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); touched = true; deliver(); } },
        h("p", { class: "compose-bar" }, "New message"),
        h("p", { class: "compose-line" }, h("span", {}, "To"), address),
        h("p", { class: "compose-line subject" }, h("span", {}, "Subject"), h("span", {}, "Send ", h("label", {}, "$", amount), " to ", h("label", {}, name, "@gmail.com"))),
        h("p", { class: "compose-body" }, "The subject says it all. Change the amount or the name and press Send."),
        h("div", { class: "compose-end" }, send, error, toast)),
      h("ol", { class: "trail" }, trail)),
    h("div", { class: "stage-phone" }, phone(app.node)));

  const node = h("section", { class: `hero${still ? "" : " wait"}` },
    h("div", { class: "hero-text" },
      h("h1", {}, "Send money from your Gmail"),
      h("p", { class: "lead" }, "Write one email and approve it with your fingerprint. Anyone with a Gmail address can be paid, even if they have never used Inbux."),
      h("div", { class: "row" }, h("a", { class: "button big", href: start.href }, start.text), h("a", { class: "button quiet big", href: "#how" }, "How it works"))),
    stage);

  /** Sends the first one by itself, unless the visitor is already typing. */
  const begin = async (page: AbortSignal) => {
    if (still) return;
    await wait(2000);
    if (!touched && !page.aborted) await deliver();
  };
  return { node, begin };
}
