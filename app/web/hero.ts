/** The top of the home page: write an email, press Send, and watch the money arrive. */
import type { Scene } from "./scene.ts";
import { type Child, fingerprint, h, icons, rings } from "./ui.ts";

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

export function hero(address: string, still: boolean, ...actions: Child[]) {
  const scene: Scene = { progress: 0, fly: 0, born: performance.now(), amount: "$20" };
  const canvas = h("canvas", { "aria-hidden": "true" });
  const amount = h("input", { value: "20", inputmode: "numeric", maxlength: "4", autocomplete: "off", "aria-label": "Amount in dollars" });
  const name = h("input", { value: "joanne", maxlength: "18", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "Gmail name" });
  const send = h("button", { type: "submit" }, "Send");
  const error = h("p", { class: "error", role: "alert" });
  const status = h("p", { class: "flight", role: "status" });
  const face = h("span", { class: "face", "aria-hidden": "true" }, "J");
  const owner = h("b", {}, "joanne@gmail.com");
  const total = h("p", { class: "total" }, "$0");
  const notes = h("div", { class: "notes", "aria-live": "polite" });
  const inbox = h("div", { class: "window inbox" },
    h("div", { class: "owner" }, face, h("p", {}, h("span", {}, "Their inbox"), owner)), total, notes);

  let money = 0;
  let touched = false;
  let busy = false;
  // Fields as wide as their text, also where CSS cannot do it.
  const fit = (el: HTMLInputElement) => {
    if (CSS.supports("field-sizing", "content")) return;
    el.style.width = `${Math.max(el.value.length, 1) + 0.6}ch`; };
  const meet = () => {
    const who = `${name.value.trim().toLowerCase() || "name"}@gmail.com`;
    if (owner.textContent === who) return;
    owner.textContent = who;
    face.textContent = who[0]!.toUpperCase();
    money = 0;
    total.textContent = "$0";
    notes.replaceChildren();
  };
  for (const el of [amount, name]) {
    fit(el);
    el.addEventListener("input", () => { touched = true; error.textContent = ""; fit(el); if (!busy) meet(); });
    el.addEventListener("focus", () => { touched = true; });
  }
  const say = (icon: Node, text: string) => {
    status.replaceChildren(icon, text);
    status.classList.remove("fresh");
    void status.offsetWidth;
    status.classList.add("fresh");
  };

  const deliver = async () => {
    if (busy) return;
    const n = Number(amount.value);
    if (!/^\d{1,4}$/.test(amount.value) || !n) return void (error.textContent = "Type an amount, like 20.");
    if (!/^[a-z0-9.]+$/i.test(name.value.trim())) return void (error.textContent = "Type a Gmail name, like joanne.");
    busy = true;
    meet();
    send.disabled = true;
    send.textContent = "Sending…";
    const label = `$${n.toLocaleString("en-US")}`;
    scene.amount = label;
    if (!still) {
      say(icons.mail(), "Email sent");
      await over(1500, (t) => { scene.progress = t; });
      say(fingerprint(), "Approved with your fingerprint");
      await wait(650);
      await over(750, (t) => { scene.fly = t; });
      inbox.classList.remove("hit");
      void inbox.offsetWidth;
      inbox.classList.add("hit");
    }
    say(icons.done(), "The money is there");
    notes.prepend(h("div", { class: "note fresh" }, h("b", {}, `you@gmail.com sent you ${label}`), h("span", {}, "Just now")));
    while (notes.children.length > 2) notes.lastChild!.remove();
    const before = money;
    money += n;
    const show = (v: number) => { total.textContent = `$${Math.round(v).toLocaleString("en-US")}`; };
    if (still) show(money);
    else {
      await over(600, (t) => show(before + (money - before) * (1 - (1 - t) ** 3)));
      Object.assign(scene, { progress: 0, fly: 0, born: performance.now() });
    }
    send.disabled = false;
    send.textContent = "Send again";
    busy = false;
  };

  const compose = h("form", { class: "window compose", novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); touched = true; deliver(); } },
    h("div", { class: "window-top" }, h("b", {}, "New message"), h("span", { class: "dots3", "aria-hidden": "true" }, h("i", {}), h("i", {}), h("i", {}))),
    h("p", { class: "line" }, h("span", {}, "To"), address),
    h("div", { class: "line" }, h("span", {}, "Subject"), h("p", { class: "write" }, "Send ", h("label", {}, "$", amount), " to ", h("label", {}, name, "@gmail.com"))),
    error, h("div", {}, send));

  const node = h("section", { class: `hero${still ? "" : " wait"}` }, rings(),
    h("h1", {}, "Send money from your Gmail"),
    h("p", { class: "lead rise" }, "Write an email, approve it with your fingerprint, and the money is theirs. No app needed."),
    h("div", { class: "stage rise" }, canvas, compose, status, inbox),
    h("div", { class: "row rise" }, actions));

  /** Sends the first one by itself, unless the visitor is already typing. */
  const begin = async (page: AbortSignal) => {
    if (still) return;
    amount.value = name.value = "";
    [amount, name].forEach(fit);
    await wait(900);
    for (const [el, text] of [[amount, "20"], [name, "joanne"]] as const) {
      for (const letter of text) {
        if (touched || page.aborted) break;
        el.value += letter;
        fit(el);
        await wait(75);
      }
    }
    if (touched || page.aborted) {
      amount.value ||= "20";
      name.value ||= "joanne";
      [amount, name].forEach(fit);
      return;
    }
    meet();
    await wait(350);
    if (!touched && !page.aborted) await deliver();
  };
  return { node, canvas, scene, begin };
}
