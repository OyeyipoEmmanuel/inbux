import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256 } from "../src/files.ts";
import { website } from "../src/website.ts";
import { nameless } from "../web/visits.ts";

test("allows the page's import map as a browser reads it", () => {
  const { files, inline } = website();
  const page = String(files.get("/index.html")!.content);
  assert.ok(!page.includes("\r"));
  const map = page.split('<script type="importmap">')[1]!.split("</script>")[0]!;
  assert.equal(inline, `'sha256-${sha256(map).toString("base64")}'`);
});

test("loads every script at once", () => {
  const { files } = website();
  const page = String(files.get("/index.html")!.content);
  for (const path of ["/app.ts", "/pages/home.ts", "/motion.ts", "/lib/gsap/index.js"]) {
    assert.ok(page.includes(`<link rel="modulepreload" href="${path}" />`), path);
  }
});

test("counts visits without payment ids", () => {
  const id = "a1".repeat(16);
  assert.equal(nameless(`https://inbux.app/practice/pay/${id}?x=${id}#${id}`), "https://inbux.app/practice/pay/[id]");
  assert.equal(nameless("https://inbux.app/account"), "https://inbux.app/account");
});
