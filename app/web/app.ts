/** Finds the page for the address and draws it. */
import { get, link, practice, Refusal } from "./api.ts";
import { mailbox } from "./mailbox.ts";
import { account } from "./pages/account.ts";
import { deal } from "./pages/deal.ts";
import { home } from "./pages/home.ts";
import { open, recover } from "./pages/open.ts";
import { request } from "./pages/request.ts";
import { h, icons, titled } from "./ui.ts";
import { count } from "./visits.ts";

export interface Config {
  address: string;
  /** Whether the server can read real email. */
  open: boolean;
  /** Seconds before a new passkey takes over. */
  delay: number;
  /** The deadlines a deal can have, in seconds. The first is the usual one. */
  deadlines: number[];
  /** Real transactions to show as examples. */
  examples: { paid?: string; refused?: string };
}
export type Page = (o: {
  config: Config;
  /** Ends when the person leaves the page. */
  page: AbortSignal;
  id: string;
  redraw: () => void;
  /** Runs once the page is on the screen. */
  shown: (then: () => void | Promise<void>) => void;
}) => Node | Promise<Node>;

const PAGES: [RegExp, Page][] = [
  [/^\/?$/, home],
  [/^\/open$/, open],
  [/^\/recover$/, recover],
  [/^\/account$/, account],
  [/^\/deal\/([0-9a-f]{32})$/, deal],
  [/^\/(?:approve|pay)\/([0-9a-f]{32})$/, request],
];

let leave = new AbortController();
let last = "";
let frame: { practice: boolean; main: HTMLElement } | undefined;

export async function go(path: string, section = "") {
  history.pushState(null, "", path);
  const drawn = draw();
  scrollTo(0, 0);
  if (!section) return;
  await drawn;
  if (location.pathname === path) jump(section, "instant");
}
function jump(section: string, behavior: ScrollBehavior) {
  const target = document.getElementById(section);
  // A pinned section moves inside its holder, so the holder marks where it starts.
  (target?.closest(".pin-spacer") ?? target)?.scrollIntoView({ behavior });
}

const SECTIONS = [["how", "How it works"], ["deals", "Deals"], ["safety", "Security"], ["cheat", "Try to cheat"], ["questions", "Questions"]] as const;
const sections = () => SECTIONS.map(([id, name]) => h("a", { href: `/#${id}` }, name));

/** Everything in the top bar, for screens too narrow to show it. */
function menu(bar: HTMLElement, config: Config) {
  const lines = h("button", { type: "button", class: "burger", popovertarget: "menu", "aria-label": "Menu" }, h("i", {}), h("i", {}));
  const place = () => sheet.style.setProperty("--top", `${bar.getBoundingClientRect().bottom}px`);
  const sheet = h("nav", {
    id: "menu", class: "menu", popover: "auto", "aria-label": "Menu", onbeforetoggle: place,
    ontoggle: (e: ToggleEvent) => lines.classList.toggle("open", e.newState === "open"),
    onclick: (e: Event) => (e.target as Element).closest("a") && sheet.hidePopover(),
  },
    sections(),
    h("div", { class: "menu-end" },
      h("a", { class: "button quiet wide", href: link("/account") }, practice() ? "Account" : "Sign in"),
      practice() ? h("a", { class: "button wide", href: "/" }, "Leave practice mode")
        : [h("a", { class: "button wide", href: config.open ? "/open" : "/practice" }, config.open ? "Open account" : "Try it now"),
          config.open && h("a", { class: "menu-more", href: "/practice" }, "Try practice mode")]));
  return { lines, sheet };
}

function shell(config: Config): HTMLElement {
  const main = h("div", {});
  const end = h("div", { class: "bar-end" }, h("a", { class: "sign", href: link("/account") }, practice() ? "Account" : "Sign in"),
    !practice() && h("a", { class: "button", href: config.open ? "/open" : "/practice" }, config.open ? "Open account" : "Try it now"));
  const bar = h("header", { class: "bar" },
    h("a", { class: "brand", href: practice() ? "/practice" : "/" }, icons.logo(), "Inbux"),
    h("nav", { class: "links", "aria-label": "Sections" }, sections()), end);
  const { lines, sheet } = menu(bar, config);
  end.append(lines);
  bar.append(sheet);
  document.querySelector("#app")!.replaceChildren(
    ...(practice() ? [h("p", { class: "notice" }, "Practice mode: the mailbox on this page stands in for Gmail. ", h("a", { href: "/" }, "Leave"))] : []),
    bar,
    practice() ? h("main", { class: "with-mailbox" }, main, mailbox(config.address)) : h("main", {}, main));
  return main;
}

async function draw(): Promise<void> {
  const here = location.pathname;
  try {
    await show();
  } catch (e) {
    if (!(e instanceof Refusal)) console.warn(e);
    if (location.pathname !== here) return;
    const again = h("button", { type: "button", class: "wide", onclick: () => draw() }, "Try again");
    const sorry = h("div", { class: "card sheet-page stack" }, h("h1", {}, "Inbux is not answering"),
      h("p", { class: "soft" }, "Your money is safe: it lives on Stellar, not on this website. Check your connection and try again."), again);
    if (frame) frame.main.replaceChildren(sorry);
    else document.querySelector("#app")!.replaceChildren(h("main", {}, sorry));
  }
}

async function show() {
  leave.abort();
  leave = new AbortController();
  titled();
  const page = leave.signal;
  const config = await get<Config>("/config");
  if (page.aborted) return;
  if (frame?.practice !== practice()) frame = { practice: practice(), main: shell(config) };
  const path = location.pathname.replace(/^\/practice/, "");
  const after: (() => void | Promise<void>)[] = [];
  const [match, build] = PAGES.map(([p, s]) => [p.exec(path), s] as const).find(([m]) => m) ?? [];
  const content = build
    ? await build({ config, page, id: match?.[1] ?? "", redraw: draw, shown: (then) => after.push(then) })
    : h("div", { class: "card sheet-page stack" }, h("h1", {}, "There is no page here"), h("p", { class: "soft" }, "The link may be old or incomplete."), h("a", { class: "button wide", href: link("/") }, "Go to the start"));
  if (page.aborted) return;
  const landing = path === "" || path === "/";
  document.body.classList.toggle("landing", landing && !practice());
  document.body.classList.toggle("inside", path === "/account");
  // Pages arrive once; redrawing the same page stays still.
  if (last !== location.pathname && content instanceof HTMLElement) {
    content.classList.add("enter");
    setTimeout(() => content.classList.remove("enter"), 1100);
  }
  last = location.pathname;
  frame.main.replaceChildren(content);
  // The home page grows when its animation starts, and a link may point below that.
  await Promise.all(after.map((then) => then()));
}

addEventListener("popstate", draw);
addEventListener("click", (e) => {
  const a = (e.target as Element).closest?.("a");
  if (!a || a.target || a.origin !== location.origin || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  if (a.hash && a.pathname === location.pathname) {
    jump(a.hash.slice(1), matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
    return;
  }
  go(a.pathname, a.hash.slice(1));
});
count();
draw();
