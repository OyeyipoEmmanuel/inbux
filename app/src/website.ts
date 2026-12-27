/** Loads the website's files. Browsers get the TypeScript with its types removed. */
import { readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extname, join, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { sha256 } from "./files.ts";

const WEB = join(import.meta.dirname, "../web");
const MODULES = join(import.meta.dirname, "../node_modules");
const FONTS = {
  "/fonts/text.woff2": "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
  "/fonts/mono.woff2": "@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2",
};
/** Libraries the pages import, as named in index.html. */
const LIBRARIES = ["gsap/index.js", "gsap/ScrollTrigger.js", "gsap/SplitText.js"];
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
const WEEK = "public, max-age=604800";

export interface File {
  type: string;
  content: Buffer | string;
  gzip?: Buffer;
  cache: string;
}

export function website(): { files: Map<string, File>; inline: string } {
  const files = new Map<string, File>();
  const add = (path: string, type: string, content: string, cache: string) =>
    files.set(path, { type, content, gzip: gzipSync(content), cache });

  for (const [path, file] of Object.entries(FONTS)) {
    files.set(path, { type: "font/woff2", content: readFileSync(join(MODULES, file)), cache: WEEK });
  }
  // Each library and the files it imports by relative path.
  const library = (name: string) => {
    const path = `/lib/${name}`;
    if (files.has(path)) return;
    const text = readFileSync(join(MODULES, name), "utf8");
    add(path, TYPES[".js"]!, text, WEEK);
    for (const [, next] of text.matchAll(/(?:from|import)\s*["'](\.[^"']+)["']/g)) library(posix.join(posix.dirname(name), next!));
  };
  LIBRARIES.forEach(library);

  for (const name of readdirSync(WEB, { recursive: true, encoding: "utf8" })) {
    const type = TYPES[extname(name)];
    if (!type) continue;
    // Browsers read Windows line ends as plain ones, so the hash below must too.
    const text = readFileSync(join(WEB, name), "utf8").replaceAll("\r\n", "\n");
    add("/" + name.replaceAll("\\", "/"), type, name.endsWith(".ts") ? stripTypeScriptTypes(text) : text, "no-cache");
  }
  // Scripts import each other, so without this the browser would find them one trip at a time.
  const page = files.get("/index.html")!;
  const scripts = [...files].filter(([, f]) => f.type === TYPES[".js"]).map(([path]) => `<link rel="modulepreload" href="${path}" />`);
  add("/index.html", page.type, (page.content as string).replace("</head>", `${scripts.join("\n")}\n</head>`), page.cache);
  // The page may run its own import map, and no other inline script.
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(files.get("/index.html")!.content as string)![1]!;
  return { files, inline: `'sha256-${sha256(map).toString("base64")}'` };
}
