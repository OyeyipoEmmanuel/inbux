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
  svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d }));
export const icons = {
  done: () => icon("M4.5 12.5l5 5 10-11"),
  now: () => icon("M12 3a9 9 0 1 0 9 9"),
  later: () => icon("M12 12h.01"),
  mail: () => icon("M4 6h16v12H4zM4.5 7l7.5 6 7.5-6"),
  arrow: () => icon("M5 12h14M13 6l6 6-6 6"),
  lock: () => icon("M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11"),
  wallet: () => icon("M4 7.5h13.5a2 2 0 0 1 2 2V18a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18zM4 7.5l11-3v3M16 13.5h.01"),
  out: () => icon("M8 16L17 7M9 7h8v8"),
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

/** A person's first letter, always in the same colour for the same person. */
export const face = (who: string) =>
  h("span", { class: `face tone${[...who].reduce((n, c) => n + c.charCodeAt(0), 0) % 4}`, "aria-hidden": "true" }, who[0]!.toUpperCase());

/** An amount with its cents written lighter: $1,240.50. */
export function sum(amount: string): (Node | string)[] {
  const [whole, cents = "00"] = amount.split(".");
  return [whole!, h("span", { class: "cents" }, `.${cents}`)];
}

/** Lines of a name and a value, as on a bank statement. */
export const lines = (rows: [string, Child][]) =>
  h("dl", { class: "lines" }, rows.map(([name, value]) => h("div", {}, h("dt", {}, name), h("dd", {}, value))));

export interface ReceiptProps {
  from: string;
  to: string;
  amount: string;
  /** When Stellar confirmed it. */
  settled?: number | undefined;
  fresh?: boolean;
  /** What a deal is for. */
  terms?: string;
  /** Shown until it is settled. */
  state?: string;
  /** The part a cheat changed. */
  forged?: "amount" | "to" | "again" | undefined;
}
/** Every payment is one of these. */
export function receipt({ from, to, amount, settled, fresh = false, state = "Not sent", forged, terms }: ReceiptProps) {
  const person = (who: string) => [face(who), h("span", {}, who.split("@")[0]!, who.includes("@") && [h("wbr"), `@${who.split("@")[1]}`])];
  const paid = settled !== undefined && !forged;
  return h("div", { class: `pay card${forged ? " forged" : ""}` },
    h("div", { class: "pay-top" }, h("span", {}, "Amount"),
      forged ? h("span", { class: "pill bad fresh" }, "Refused by Stellar")
        : paid ? h("span", { class: `pill good${fresh ? " fresh" : ""}` }, icons.done(), "Settled") : h("span", { class: "pill" }, state)),
    h("p", { class: `sum${forged === "amount" ? " changed" : ""}` }, sum(amount)),
    lines([
      ["From", person(from)],
      ["To", forged === "to" ? h("span", { class: "changed" }, to) : person(to)],
      ...(terms ? [["For", terms] as [string, Child]] : []),
      ["Fee", "$0, we pay it"],
      ...(paid ? [["Settled", new Date(settled).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" })] as [string, Child]] : []),
    ]));
}

export const explorer = (tx: string) => `https://stellar.expert/explorer/testnet/tx/${tx}`;

/** Runs `work` with the button disabled and shows what went wrong next to it. */
export function action(label: string, busy: string, work: () => Promise<unknown>, style = "") {
  const error = h("p", { class: "error", role: "alert" });
  const button = h("button", { type: "button", class: style, onclick: async () => {
    button.disabled = true;
    button.replaceChildren(h("span", { class: "spin", "aria-hidden": "true" }), busy);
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

const TITLE = document.title;
/** Names the browser tab, for people who are in another one. */
export const titled = (text?: string) => {
  document.title = text ? `${text} · Inbux` : TITLE;
};

/**
 * Runs `look` again and again until the page changes or it returns null, and at once when the person
 * comes back. Rests while the tab is hidden, unless `keep` says that something is about to happen.
 */
export function repeat(page: AbortSignal, look: () => Promise<number | null>, keep = () => false) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [looking, over] = [false, false];
  const next = async (): Promise<void> => {
    clearTimeout(timer);
    if (page.aborted || looking || over || (document.hidden && !keep())) return;
    looking = true;
    const wait = await look().catch(() => 3000);
    looking = false;
    if (wait === null) over = true;
    else timer = setTimeout(next, wait);
  };
  document.addEventListener("visibilitychange", next, { signal: page });
  addEventListener("focus", next, { signal: page });
  next();
}
