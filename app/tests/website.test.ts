import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256 } from "../src/files.ts";
import { website } from "../src/website.ts";

test("allows the page's import map as a browser reads it", () => {
  const { files, inline } = website();
  const page = String(files.get("/index.html")!.content);
  assert.ok(!page.includes("\r"));
  const map = page.split('<script type="importmap">')[1]!.split("</script>")[0]!;
  assert.equal(inline, `'sha256-${sha256(map).toString("base64")}'`);
});
