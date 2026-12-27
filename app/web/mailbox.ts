/** The practice mailbox: stands in for Gmail so anyone can try Inbux without sending real email. */
import { box, get, post } from "./api.ts";
import { h, icons } from "./ui.ts";

interface Letter { to: string; subject: string; time: number; parts: { title: string; lines: string[]; button?: { text: string; url: string } } }

let subject: HTMLInputElement | undefined;
/** Puts a subject into the mailbox, ready to send. */
export function draft(text: string) {
  if (!subject) return;
  subject.value = text;
  subject.focus({ preventScroll: true });
  subject.closest(".mailbox")!.scrollIntoView({ block: "nearest", behavior: "instant" });
}

export function mailbox(address: string) {
  const letters = h("div", { class: "letters", "aria-live": "polite" });
  const status = h("p", { class: "small soft", role: "status" });
  const from = h("span", {}, "you");
  let shown = "";
  const refresh = async () => {
    const all = await get<{ you: string; letters: Letter[] }>(`/box/${box()}`);
    from.textContent = all.you;
    const now = JSON.stringify(all.letters);
    if (now === shown) return;
    shown = now;
    letters.replaceChildren(...all.letters.map((l) =>
      h("article", { class: "letter" },
        h("p", { class: "small soft" }, l.to === all.you ? "To you" : `To ${l.to}`),
        h("h3", {}, l.parts.title),
        l.parts.lines.map((line) => h("p", {}, line)),
        l.parts.button && h("a", { class: "button", href: new URL(l.parts.button.url).pathname }, l.parts.button.text))));
  };
  const button = h("button", { type: "submit" }, "Send");
  subject = h("input", { name: "subject", autocomplete: "off", maxlength: "200", placeholder: "Send $20 to name@gmail.com" });
  const send = async (e: Event) => {
    e.preventDefault();
    if (!subject!.value.trim()) return;
    button.disabled = true;
    status.replaceChildren(h("span", { class: "spin", "aria-hidden": "true" }), " Sent. Inbux is reading it…");
    try {
      const { outcome } = await post<{ outcome: string }>(`/box/${box()}`, { subject: subject!.value.trim() });
      status.textContent = outcome.startsWith("ignored") ? outcome : "";
      subject!.value = "";
      await refresh();
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    button.disabled = false;
  };
  refresh().catch(() => {});
  const timer = setInterval(() => (panel.isConnected ? refresh().catch(() => {}) : clearInterval(timer)), 2500);
  const panel = h("aside", { class: "card mailbox", "aria-label": "Practice mailbox" },
    h("header", {}, icons.mail(), h("div", {}, h("h2", {}, "Practice mailbox"), h("p", { class: "small" }, "Stands in for Gmail. No real email is sent."))),
    h("form", { onsubmit: send },
      h("p", { class: "small" }, "From: ", from, h("br"), `To: ${address}`),
      h("label", {}, "Subject", subject), h("div", {}, button), status),
    letters);
  return panel;
}
