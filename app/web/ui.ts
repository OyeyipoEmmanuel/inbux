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

function svg(tag: string, props: Props, ...children: (Element | string)[]) {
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
  logo: () =>
    svg("svg", { viewBox: "0 0 32 32", "aria-hidden": "true" },
      svg("rect", { y: "4", width: "32", height: "24", rx: "5", fill: "#1b46b0" }),
      svg("path", { d: "M5 10l11 8 11-8", fill: "none", stroke: "#fff", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" })),
};

/** The postmark that Stellar's confirmation puts over a stamp. */
export function postmark(time: number, fresh: boolean) {
  const text = (y: string, size: string, content: string) =>
    svg("text", { x: "50", y, "text-anchor": "middle", "font-size": size, "font-weight": "700", fill: "currentColor", stroke: "none" }, content);
  const date = new Date(time);
  return svg("svg", { class: `postmark${fresh ? " fresh" : ""}`, viewBox: "0 0 170 100", fill: "none", stroke: "currentColor", "stroke-width": "2.5", "aria-hidden": "true" },
    svg("circle", { cx: "50", cy: "50", r: "44" }), svg("circle", { cx: "50", cy: "50", r: "38", "stroke-width": "1" }),
    text("38", "12", "STELLAR"),
    text("55", "14", date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })),
    text("71", "11", date.toLocaleTimeString("en-GB")),
    ...[26, 42, 58, 74].map((y) => svg("path", { d: `M96 ${y}q9 -9 18 0t18 0t18 0t18 0` })));
}

export interface EnvelopeProps {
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
export function envelope({ from, to, amount, settled, fresh = false, forged, kind = "Send" }: EnvelopeProps) {
  return h("div", { class: "envelope" },
    h("div", { class: "inside" },
      h("p", { class: "from" }, "From", h("br"), from),
      h("div", { class: `stamp${forged === "amount" ? " forged" : ""}` },
        h("div", {}, h("span", {}, "USDC"), h("strong", { class: amount.length > 4 ? "long" : "" }, amount), h("span", {}, "Test money"))),
      h("p", { class: "to" }, h("span", { class: "soft small" }, `${kind} to`), h("b", { class: forged === "to" ? "struck" : "" }, to)),
      settled !== undefined && !forged && postmark(settled, fresh),
      forged && h("div", { class: "refused fresh", role: "img", "aria-label": "Refused by Stellar" }, "Refused")));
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
