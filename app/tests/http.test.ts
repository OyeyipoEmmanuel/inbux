/** Requests and emails that no honest person sends. None may stop the server for the others. */
import assert from "node:assert/strict";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { BadMail, readMail } from "../src/dkim.ts";
import { site } from "../src/http.ts";
import { Service } from "../src/service.ts";
import { Store, type Request } from "../src/store.ts";

const store = new Store(":memory:");
const queue = { queue: 0 };
const service = new Service({ store, prover: queue, inbux: { deployment: {} } } as any);
const world: any = { service, store, address: "pay@inbux.app", open: true, delay: 60, practice: {} };
const server = site(world, world, "http://localhost");
let port = 0;
before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", () => ((port = (server.address() as AddressInfo).port), r()))));
after(() => server.close());

/** Sends a request exactly as written, which fetch would tidy up first. */
const raw = (line: string) =>
  new Promise<string>((resolve) => {
    let text = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(`${line} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`));
    socket.on("data", (d) => (text += d)).on("close", () => resolve(text));
  });
const status = async (line: string) => Number((await raw(line)).split(" ")[1]);
const call = (path: string, body: string, type = "application/json") =>
  fetch(`http://127.0.0.1:${port}/api/${path}`, { method: "POST", headers: { "content-type": type }, body });

test("strange addresses get an answer", async () => {
  for (const path of ["//", "//x:99999/", "/%", "/api", "/api/", "/api//", "/api/practice", "/api/__proto__/x", "/../.secrets/pepper", "/..%2f.secrets%2fpepper"]) {
    const n = await status(`GET ${path}`);
    assert.ok(n === 200 || n === 404, `${path}: ${n}`);
  }
  assert.equal(await status("GET /"), 200);
  assert.doesNotMatch(await raw("GET /../.secrets/pepper"), /^[0-9a-f]{40,}$/m);
});
test("link previews can ask for the headers only", async () => {
  const text = await raw("HEAD /");
  assert.match(text, /^HTTP\/1.1 200/);
  assert.equal(text.split("\r\n\r\n")[1], "");
});
test("strange bodies are refused", async () => {
  for (const [path, body, type] of [
    ["session", "{"], ["session", "null"], ["session", "[]"], ["session", '{"credential":5}'], ["passkeys", '{"passkey":{}}'],
    ["session", "{}", "text/plain"], ["session", `{"x":"${"a".repeat(20_000)}"}`], ["requests/x/approve", '{"expires":-1}'],
    ["requests/x/cheat", '{"how":"constructor"}'],
  ] as const) assert.equal((await call(path, body, type)).status, 400, `${path} ${body.slice(0, 30)}`);
});
test("an account needs a sign-in", async () => {
  for (const path of ["account", "activity", "recovery", "gifts/1"]) assert.equal(await status(`GET /api/${path}`), 401, path);
  assert.equal((await call("plans", "{}")).status, 401);
});
test("a full line says so instead of making people wait", async () => {
  queue.queue = 6;
  const r = await call("practice/box/0123456789abcdef", '{"subject":"hello"}');
  assert.match((await r.json() as any).error, /Many people/);
  queue.queue = 0;
});

test("emails naming an impossible key are ignored, not tried again", async () => {
  for (const s of ["a".repeat(80), "a..b", "x y", "../x"]) {
    const h = "from:from:subject:subject";
    const mail = `DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=${s}; t=1; h=${h}; bh=x; b=AAAA\r\nFrom: a@gmail.com\r\nSubject: x\r\n\r\n`;
    await assert.rejects(readMail(Buffer.from(mail)), BadMail, s);
  }
});

const request = (id: string, change: Partial<Request>): Request => ({
  id, kind: "pay", status: "waiting", digest: id, sender: "maria@gmail.com", recipient: null, amount: null, units: null, subject: "", message_id: "",
  signed: Buffer.alloc(1), signature: Buffer.alloc(1), modulus: Buffer.alloc(1), time: 1000, proof: null, tx: null, error: null, gift: null, times: "{}", approval: null, resources: null, deal: null, ...change,
});
test("only unfinished work is picked up after a restart", () => {
  const s = new Store(":memory:");
  s.add(request("no proof yet", {}));
  s.add(request("opening", { kind: "open", status: "sending" }));
  s.add(request("waits for approval", { proof: "x" }));
  s.add(request("old", { time: 1 }));
  s.add(request("done", { status: "done" }));
  s.add(request("being sent", { status: "sending", proof: "x" }));
  assert.deepEqual(s.unproven(500).map((r) => r.id), ["no proof yet", "opening"]);
});
test("nobody can take over the name of somebody's passkey", () => {
  const s = new Store(":memory:");
  s.addPasskey("zz", Buffer.alloc(65), "phone");
  s.link("zz", "maria@gmail.com");
  s.addPasskey("aa", Buffer.alloc(65, 1), "phone");
  s.link("aa", "thief@gmail.com");
  assert.equal(s.passkeyOf("phone")?.address, "maria@gmail.com");
});
test("gifts reach people who opened an account meanwhile", () => {
  const s = new Store(":memory:");
  for (const [number, recipient] of [["1", "kofi@gmail.com"], ["2", "ada@gmail.com"]] as const) s.addGift({ number, recipient, sender: "m", units: "1", status: "waiting" });
  s.addPasskey("k", Buffer.alloc(65), "c");
  s.link("k", "kofi@gmail.com");
  assert.deepEqual(s.giftsToCollect().map((g) => g.number), ["1"]);
});
