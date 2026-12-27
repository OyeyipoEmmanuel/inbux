/** Shows that something is happening, step by step: a turning ring that ends as a drawn check. */
import { fingerprint, h, icons, svg, titled, type Child } from "./ui.ts";

/** "you" means it is the person's turn. */
export type State = "busy" | "you" | "done" | "bad";

export function mark(state: State) {
  const ring = { cx: "32", cy: "32", r: "29", pathLength: "1" };
  const finger = fingerprint();
  for (const [name, value] of Object.entries({ x: "14", y: "14", width: "36", height: "36" })) finger.setAttribute(name, value);
  return svg("svg", { class: "mark", "data-state": state, viewBox: "0 0 64 64", fill: "none", "stroke-width": "4", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    svg("circle", { ...ring, class: "track" }), svg("circle", { ...ring, class: "arc" }), finger,
    svg("path", { class: "tick", d: "M20 33.5l8.5 8.5L45 24.5", pathLength: "1" }),
    svg("path", { class: "cross", d: "M23 23l18 18M41 23L23 41" }));
}

export interface View {
  state: State;
  title: string;
  text: Child;
  /** Every step, and how many of them are over. */
  steps?: string[];
  over?: number;
  end?: () => Child;
}

/** `level` is the heading's tag. The same ring stays on the screen, so it can become the check. */
export function journey(level: "h1" | "h2") {
  const sign = mark("busy");
  const title = h(level, {});
  const text = h("p", { class: "soft" });
  const list = h("ol", { class: "checks" });
  const end = h("div", { class: "journey-end" });
  const node = h("div", { class: "journey" }, sign, h("div", { class: "stack tight", role: "status" }, title, text), list, end);
  let shown = "";
  const show = ({ state, title: heading, text: words, steps = [], over = 0, end: last }: View) => {
    const now = JSON.stringify([state, heading, steps, over, words instanceof Node ? words.textContent : words]);
    // Buttons keep their own state while nothing changes.
    if (now === shown) return;
    shown = now;
    sign.setAttribute("data-state", state);
    title.textContent = heading;
    titled(heading);
    text.replaceChildren(...[words].flat().filter((x): x is Node | string => !!x) as (Node | string)[]);
    list.replaceChildren(...steps.map((s, i) => {
      const kind = i < over ? "done" : i === over && state === "busy" ? "now" : "";
      return h("li", { class: kind }, kind === "done" ? icons.done() : kind === "now" ? icons.now() : icons.later(), h("b", {}, s));
    }));
    end.replaceChildren(...[last?.()].flat().filter((x): x is Node => x instanceof Node));
  };
  return { node, show };
}
