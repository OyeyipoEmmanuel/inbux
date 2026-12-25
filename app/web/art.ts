/** Drawings for the home page and the account page. */
import { svg } from "./ui.ts";

const shape = (tag: string, props: Record<string, string>) => svg(tag, props);
const path = (d: string, fill: string, more: Record<string, string> = {}) => shape("path", { d, fill, ...more });
const dot = (cx: number, cy: number, r: number, fill: string, more: Record<string, string> = {}) =>
  shape("circle", { cx: `${cx}`, cy: `${cy}`, r: `${r}`, fill, ...more });
const box = (x: number, y: number, width: number, height: number, rx: number, fill: string, more: Record<string, string> = {}) =>
  shape("rect", { x: `${x}`, y: `${y}`, width: `${width}`, height: `${height}`, rx: `${rx}`, fill, ...more });
const line = (d: string, stroke: string, width: number, more: Record<string, string> = {}) =>
  path(d, "none", { stroke, "stroke-width": `${width}`, "stroke-linecap": "round", "stroke-linejoin": "round", ...more });

const [HAIR, SKIN, SHADE, INK, BLUE, DEEP, GOLD] = ["#24153a", "#a8663f", "#8d5231", "#0c0f1f", "#2447ff", "#1633d6", "#ffb400"];

/** Joanne, looking at her phone. `.smile` and `.calm` are her two moods. */
export function joanne() {
  const curls = [[150, 190, 52], [165, 130, 54], [212, 88, 56], [270, 74, 58], [326, 94, 54], [366, 140, 52], [374, 198, 50], [360, 250, 44], [160, 246, 44]] as const;
  return svg("svg", { class: "joanne", viewBox: "0 0 520 560", role: "img", "aria-label": "Joanne holding her phone" },
    dot(260, 300, 236, "#fff", { opacity: "0.6" }),
    svg("clipPath", { id: "bust" }, box(0, 0, 520, 300, 0, "#000"), dot(260, 300, 236, "#000")),
    svg("g", {},
      dot(262, 190, 118, HAIR), ...curls.map(([x, y, r]) => dot(x, y, r, HAIR)),
      svg("g", { "clip-path": "url(#bust)" }, path("M74 560c0-112 74-172 186-172s186 60 186 172z", BLUE), line("M420 548C452 500 430 470 392 462", DEEP, 70)),
      path("M226 300h72v80a36 36 0 0 1-72 0z", SHADE),
      path("M212 390c8 34 88 34 98 0l-14-10h-70z", DEEP),
      path("M218 380c10 30 76 30 86 0l-6-10h-74z", SHADE),
      dot(184, 254, 17, SKIN), dot(340, 254, 17, SKIN),
      path("M184 214c0-58 34-88 78-88s78 30 78 88v34c0 56-36 92-78 92s-78-36-78-92z", SKIN),
      path("M176 226c4-74 44-112 90-112s80 38 82 112c-14-34-34-52-58-60-40 20-88 20-114 60z", HAIR),
      dot(182, 284, 11, "none", { stroke: GOLD, "stroke-width": "6" }), dot(342, 284, 11, "none", { stroke: GOLD, "stroke-width": "6" }),
      line("M212 212q14-9 28 0M284 212q14-9 28 0", HAIR, 6),
      svg("g", { class: "eyes" }, shape("ellipse", { cx: "227", cy: "240", rx: "8", ry: "10", fill: INK }), shape("ellipse", { cx: "297", cy: "240", rx: "8", ry: "10", fill: INK }),
        dot(230, 236, 3, "#fff"), dot(300, 236, 3, "#fff")),
      line("M262 246q-8 20 4 24", SHADE, 5),
      dot(210, 272, 13, "#c9704f", { opacity: "0.5" }), dot(314, 272, 13, "#c9704f", { opacity: "0.5" }),
      line("M244 296q18 6 36 0", "#5c2b1a", 6, { class: "calm" }),
      svg("g", { class: "smile" }, path("M230 288q32 8 64 0c-2 28-16 38-32 38s-30-10-32-38z", "#5c2b1a"), path("M236 291q26 6 52 0l-3 10q-23 5-46 0z", "#fff")),
      svg("g", { transform: "rotate(-9 372 420)" }, box(330, 352, 84, 150, 18, INK), box(337, 359, 70, 136, 12, "#fff"),
        path("M350 392h44v30h-44z", BLUE, { rx: "4" }), line("M352 395l20 15 20-15", "#fff", 5), box(350, 432, 44, 8, 4, "#cfd7ff"), box(350, 447, 30, 8, 4, "#cfd7ff")),
      line("M348 470q-14-2-16-14M350 488q-16-2-18-14M396 500q14-14 18-36", SKIN, 21)));
}

const thing = (label: string, ...parts: Element[]) => svg("svg", { viewBox: "0 0 200 200", role: "img", "aria-label": label }, ...parts);

/** An app that is still downloading. */
export const appToInstall = () => thing("An app to install",
  box(26, 26, 148, 148, 38, BLUE), line("M100 56v50M78 86l22 22 22-22", "#fff", 13), box(54, 132, 92, 12, 6, "#8fa1ff"), box(54, 132, 38, 12, 6, "#fff"));

/** A crypto wallet. */
export const walletToSetUp = () => thing("A wallet to set up",
  path("M34 66l98-34a14 14 0 0 1 18 12v26z", "#6d3f12"), box(22, 58, 156, 112, 24, "#9b5b1c"), box(22, 58, 156, 24, 12, "#b56f27"),
  box(122, 94, 64, 42, 21, "#6d3f12"), dot(144, 115, 9, GOLD), line("M36 156h76", "#b56f27", 5, { "stroke-dasharray": "9 11" }));

/** Twelve words on a sheet of paper. */
export const wordsToKeep = () => thing("Twelve secret words to keep",
  box(36, 18, 128, 164, 16, "#fff"), box(54, 36, 62, 11, 5, INK),
  ...[0, 1, 2, 3, 4, 5].flatMap((i) => [box(54, 62 + i * 18, 40 - (i % 3) * 7, 8, 4, "#b9c1dd"), box(106, 62 + i * 18, 40 - ((i + 1) % 3) * 8, 8, 4, "#b9c1dd")]),
  dot(158, 166, 26, "#e5372c"), line("M158 153v15M158 178h.01", "#fff", 7));

/** The coin that lands in the big U. */
export const coin = () => svg("svg", { class: "drop", viewBox: "0 0 100 100", "aria-hidden": "true" },
  dot(50, 50, 50, "#e09a00"), dot(50, 48, 47, GOLD), dot(50, 48, 36, "none", { stroke: "#e09a00", "stroke-width": "4" }),
  line("M61 37c-3-5-7-7-12-7-7 0-12 4-12 9 0 12 25 6 25 18 0 6-5 10-13 10-6 0-11-3-13-8M50 23v50", "#7a4300", 6));

/** An open envelope with coins in it. `.newest` is the coin that falls in when money arrives. */
export function purse() {
  const money = (x: number, y: number, size: number, more: Record<string, string> = {}) => {
    const c = coin();
    for (const [k, v] of Object.entries({ class: "", x: `${x}`, y: `${y}`, width: `${size}`, height: `${size}`, ...more })) c.setAttribute(k, v);
    return c;
  };
  return svg("svg", { class: "purse", viewBox: "0 0 300 270", "aria-hidden": "true" },
    path("M20 112 136 18q14-10 28 0l116 94z", "#0f27ad"),
    box(20, 104, 260, 158, 20, "#1330c9"),
    money(52, 66, 88), money(158, 74, 84), money(104, 40, 92, { class: "newest" }),
    path("M20 112l116 84q14 10 28 0l116-84v130a20 20 0 0 1-20 20H40a20 20 0 0 1-20-20z", "#dfe5ff"),
    line("M34 252l84-66M266 252l-84-66", "#c3cdfb", 4));
}
