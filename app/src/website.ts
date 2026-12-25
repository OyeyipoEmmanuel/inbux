/** Loads the website's files. Browsers get the TypeScript with its types removed. */
import { readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extname, join } from "node:path";

const WEB = join(import.meta.dirname, "../web");
const MODULES = join(import.meta.dirname, "../node_modules");
const FONTS = {
  "/fonts/text.woff2": "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2",
  "/fonts/mono.woff2": "@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2",
};
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

export interface File {
  type: string;
  content: Buffer | string;
  cache: string;
}

export function website(): Map<string, File> {
  const files = new Map<string, File>();
  for (const [path, file] of Object.entries(FONTS)) {
    files.set(path, { type: "font/woff2", content: readFileSync(join(MODULES, file)), cache: "public, max-age=604800" });
  }
  for (const name of readdirSync(WEB, { recursive: true, encoding: "utf8" })) {
    const type = TYPES[extname(name)];
    if (!type) continue;
    const text = readFileSync(join(WEB, name), "utf8");
    const content = name.endsWith(".ts") ? stripTypeScriptTypes(text) : text;
    files.set("/" + name.replaceAll("\\", "/"), { type, content, cache: "no-cache" });
  }
  return files;
}
