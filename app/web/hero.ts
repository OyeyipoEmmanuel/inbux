/** The top of the home page: one line to send, and one envelope that carries it. */
import type { Scene } from "./scene.ts";
import { fingerprint, h, icons } from "./ui.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Calls `step` with 0 to 1 over some time. */
const over = (ms: number, step: (t: number) => void) =>
  new Promise<void>((done) => {
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(Math.max((now - start) / ms, 0), 1);
      step(t);
      t < 1 ? requestAnimationFrame(tick) : done();
    };
    requestAnimationFrame(tick);
  });

const ease = (t: number) => t * t * (3 - 2 * t);

export function hero(still: boolean, real: string) {
  const scene: Scene = { progress: 0, fly: 0, born: performance.now(), label: "For Joanne", amount: "$20" };
  const canvas = h("canvas", { "aria-hidden": "true" });
  const amount = h("input", { value: "20", inputmode: "numeric", maxlength: "4", autocomplete: "off", "aria-label": "Amount in dollars" });
  const name = h("input", { value: "joanne", maxlength: "18", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Gmail name" });
  const send = h("button", { type: "submit" }, "Send");
  const error = h("p", { class: "error", role: "alert" });
  const status = h("p", { class: "status-line", role: "status" }, "Write it like an email. Approve it with your fingerprint.");

  let touched = false;
  let busy = false;
  // Fields as wide as their text, also where CSS cannot do it.
  const fit = (el: HTMLInputElement) => {
    if (!CSS.supports("field-sizing", "content")) el.style.width = `${Math.max(el.value.length, 1) + 0.6}ch`;
  };
  const who = () => name.value.trim().toLowerCase();
  const person = () => who().charAt(0).toUpperCase() + who().slice(1);
  const dollars = () => `$${Number(amount.value).toLocaleString("en-US")}`;
  /** The letter in the envelope says what the line says. */
  const letter = () => {
    scene.label = `For ${person() || "…"}`;
    scene.amount = /^\d+$/.test(amount.value) ? dollars() : "$0";
  };
  for (const el of [amount, name]) {
    fit(el);
    el.addEventListener("focus", () => { touched = true; });
    el.addEventListener("input", () => {
      touched = true;
      error.textContent = "";
      fit(el);
      if (!busy) letter();
    });
  }
  const say = (icon: Node, ...text: (Node | string)[]) => {
    status.replaceChildren(icon, ...text);
    status.classList.remove("fresh");
    void status.offsetWidth;
    status.classList.add("fresh");
  };

  const deliver = async () => {
    if (busy) return;
    if (!/^\d{1,4}$/.test(amount.value) || !Number(amount.value)) return void (error.textContent = "Type an amount, like 20.");
    if (!/^[a-z0-9.]+$/i.test(who())) return void (error.textContent = "Type a Gmail name, like joanne.");
    busy = true;
    send.disabled = true;
    letter();
    const [address, title, money] = [`${who()}@gmail.com`, person(), dollars()];
    if (!still) {
      say(icons.mail(), "Email sent");
      await over(1100, (t) => { scene.progress = t; });
      say(fingerprint(), "Approved with your fingerprint");
      await wait(600);
      await over(650, (t) => { scene.fly = t * t; });
    }
    // The same envelope comes in on the other side and opens.
    scene.label = `${title} got`;
    if (!still) {
      await over(700, (t) => { scene.fly = (1 - t) ** 3 * -1; });
      await over(650, (t) => { scene.progress = 1 - ease(t); });
    }
    say(icons.done(), h("b", {}, `${address} got ${money}`), h("a", { href: real }, "Try it for real"));
    send.disabled = false;
    send.textContent = "Send again";
    busy = false;
  };

  const compose = h("form", { class: "say", novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); touched = true; deliver(); } },
    h("p", {}, "Send ", h("label", {}, "$", amount), " to ", h("label", {}, name, "@gmail.com")), send);

  const node = h("section", { class: `hero${still ? "" : " wait"}` },
    h("h1", {}, "Send money from your Gmail"),
    h("div", { class: "rise" }, compose, error, status),
    h("div", { class: "sky" }, canvas));

  /** Sends the first one by itself, unless the visitor is already typing. */
  const begin = async (page: AbortSignal) => {
    if (still) return;
    await wait(1900);
    if (!touched && !page.aborted) await deliver();
  };
  return { node, canvas, scene, begin };
}
