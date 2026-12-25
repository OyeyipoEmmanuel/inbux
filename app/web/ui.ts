/** Small helpers for building pages. Text is always added as text, never as HTML. */
export type Child = Node | string | false | null | undefined | Child[];
type Props = Record<string, string | boolean | ((e: any) => void) | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  set(el, props);
  el.append(...flat(children));
  return el;
}
function set(el: Element, props: Props) {
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === "function") el.addEventListener(name.slice(2), value);
    else if (value === true) el.setAttribute(name, "");
    else if (typeof value === "string") el.setAttribute(name, value);
  }
}
const flat = (children: Child[]): (Node | string)[] =>
  children.flatMap((c) => (Array.isArray(c) ? flat(c) : c === false || c === null || c === undefined ? [] : [c]));

export function svg(tag: string, props: Props, ...children: (Element | string)[]) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  set(el, props);
  el.append(...children);
  return el;
}
const icon = (d: string) =>
  svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d }));
export const icons = {
  done: () => icon("M4.5 12.5l5 5 10-11"),
  now: () => icon("M12 3a9 9 0 1 0 9 9"),
  later: () => icon("M12 12h.01"),
  mail: () => icon("M4 6h16v12H4zM4.5 7l7.5 6 7.5-6"),
  arrow: () => icon("M5 12h14M13 6l6 6-6 6"),
  logo: () =>
    svg("svg", { viewBox: "0 0 32 32", "aria-hidden": "true" },
      svg("rect", { width: "32", height: "32", rx: "9", fill: "#2447ff" }),
      svg("path", { d: "M7.5 11.5l8.5 6.8 8.5-6.8", fill: "none", stroke: "#fff", "stroke-width": "3.2", "stroke-linecap": "round", "stroke-linejoin": "round" }),
      svg("circle", { cx: "16", cy: "23.4", r: "2", fill: "#ffc53d" })),
};

const RIDGES = ["M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4", "M14 13.12c0 2.38 0 6.38-1 8.88", "M17.29 21.02c.12-.6.43-2.3.5-3.02",
  "M2 12a10 10 0 0 1 18-6", "M2 16h.01", "M21.8 16c.2-2 .131-5.354 0-6", "M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2",
  "M8.65 22c.21-.66.45-1.32.57-2", "M9 6.8a6 6 0 0 1 9 5.2v2"];
/** A fingerprint whose lines can be drawn one by one. Shape from Lucide (ISC license). */
export const fingerprint = (style = "") =>
  svg("svg", { class: `ridges ${style}`, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round", "aria-hidden": "true" },
    ...RIDGES.map((d) => svg("path", { d, pathLength: "1" })));

/** Rings that spread out from one point, behind blue panels. */
export const rings = () =>
  svg("svg", { class: "rings", viewBox: "0 0 800 800", fill: "none", stroke: "currentColor", "aria-hidden": "true" },
    ...Array.from({ length: 9 }, (_, i) => svg("circle", { class: "ring", cx: "400", cy: "400", r: String(70 + i * 40) })));

/** A person's first letter, always in the same colour for the same person. */
export const face = (who: string) =>
  h("span", { class: `face tone${[...who].reduce((n, c) => n + c.charCodeAt(0), 0) % 4}`, "aria-hidden": "true" }, who[0]!.toUpperCase());

export interface CardProps {
  from: string;
  to: string;
  amount: string;
  kind?: string;
  /** When Stellar confirmed it. */
  settled?: number | undefined;
  fresh?: boolean;
  /** The part a cheat changed. */
  forged?: "amount" | "to" | "again" | undefined;
}
/** Every payment is one of these. */
export function card({ from, to, amount, settled, fresh = false, forged, kind = "To" }: CardProps) {
  const person = (label: string, who: string, changed = false) =>
    h("div", { class: `person${changed ? " changed" : ""}` }, h("span", { class: "face", "aria-hidden": "true" }, who[0]!.toUpperCase()),
      h("p", {}, h("span", {}, label), h("b", {}, who.split("@")[0]!, who.includes("@") && [h("wbr"), `@${who.split("@")[1]}`])));
  return h("div", { class: `pay${forged ? " forged" : ""}` }, rings(),
    h("div", { class: "pay-top" }, h("span", {}, "Inbux"),
      settled !== undefined && !forged && h("span", { class: `settled${fresh ? " fresh" : ""}` }, icons.done(), `On Stellar, ${new Date(settled).toLocaleTimeString("en-GB")}`)),
    h("p", { class: `sum${forged === "amount" ? " changed" : ""}` }, amount),
    h("div", { class: "people" }, person("From", from), h("span", { class: "way" }, icons.arrow()), person(kind, to, forged === "to")),
    forged && h("div", { class: "stamped fresh", role: "img", "aria-label": "Refused by Stellar" }, "Refused"));
}

export const explorer = (tx: string) => `https://stellar.expert/explorer/testnet/tx/${tx}`;

/** Runs `work` with the button disabled and shows what went wrong next to it. */
export function action(label: string, busy: string, work: () => Promise<unknown>, style = "") {
  const error = h("p", { class: "error", role: "alert" });
  const button = h("button", { type: "button", class: style, onclick: async () => {
    button.disabled = true;
    button.textContent = busy;
    error.textContent = "";
    try {
      await work();
    } catch (e) {
      error.textContent = (e as Error).message;
    }
    button.disabled = false;
    button.textContent = label;
  } }, label);
  return h("div", { class: "stack tight" }, h("div", {}, button), error);
}

/** Runs `look` again and again until the page changes or it returns null. */
export function repeat(page: AbortSignal, look: () => Promise<number | null>) {
  const next = async () => {
    if (page.aborted) return;
    const wait = await look().catch(() => 3000);
    if (wait !== null) setTimeout(next, wait);
  };
  next();
}
