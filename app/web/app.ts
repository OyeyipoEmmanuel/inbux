/** Finds the page for the address and draws it. */
import { get, practice } from "./api.ts";
import { mailbox } from "./mailbox.ts";
import { account } from "./pages/account.ts";
import { home } from "./pages/home.ts";
import { open, recover } from "./pages/open.ts";
import { request } from "./pages/request.ts";
import { h, icons } from "./ui.ts";

export interface Config {
  address: string;
  /** Whether the server can read real email. */
  open: boolean;
  /** Seconds before a new passkey takes over. */
  delay: number;
}
export type Page = (o: {
  config: Config;
  /** Ends when the person leaves the page. */
  page: AbortSignal;
  id: string;
  redraw: () => void;
}) => Node | Promise<Node>;

const PAGES: [RegExp, Page][] = [
  [/^\/?$/, home],
  [/^\/open$/, open],
  [/^\/recover$/, recover],
  [/^\/account$/, account],
  [/^\/(?:approve|pay)\/([0-9a-f]{32})$/, request],
];

let leave = new AbortController();
let frame: { practice: boolean; main: HTMLElement } | undefined;

export function go(path: string) {
  history.pushState(null, "", path);
  draw();
  scrollTo(0, 0);
}

function shell(config: Config): HTMLElement {
  const main = h("div", {});
  document.querySelector("#app")!.replaceChildren(
    ...(practice() ? [h("p", { class: "notice" }, "Practice mode: the mailbox is simulated and the dollars are test money. ", h("a", { href: "/" }, "Leave"))] : []),
    h("nav", { class: "bar" },
      h("a", { class: "brand", href: practice() ? "/practice" : "/" }, icons.logo(), "Inbux"),
      h("span", { class: "net" }, "Stellar test network")),
    practice() ? h("main", { class: "with-mailbox" }, main, mailbox(config.address)) : h("main", {}, main));
  return main;
}

async function draw() {
  leave.abort();
  leave = new AbortController();
  const page = leave.signal;
  const config = await get<Config>("/config");
  if (page.aborted) return;
  if (frame?.practice !== practice()) frame = { practice: practice(), main: shell(config) };
  const path = location.pathname.replace(/^\/practice/, "");
  const [match, show] = PAGES.map(([p, s]) => [p.exec(path), s] as const).find(([m]) => m) ?? [];
  const content = show
    ? await show({ config, page, id: match?.[1] ?? "", redraw: draw })
    : h("div", { class: "stack" }, h("h1", {}, "There is no page here"), h("p", {}, h("a", { href: "/" }, "Go to the start")));
  if (!page.aborted) frame.main.replaceChildren(content);
}

addEventListener("popstate", draw);
addEventListener("click", (e) => {
  const a = (e.target as Element).closest?.("a");
  if (!a || a.target || a.origin !== location.origin || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.pathname);
});
draw().catch(() => document.querySelector("#app")!.replaceChildren(h("main", {}, h("h1", {}, "Inbux is not answering"), h("p", {}, "Please reload the page in a minute."))));
