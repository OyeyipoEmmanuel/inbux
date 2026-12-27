/** What the owner sees between pressing Send and the proof. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Service } from "../src/service.ts";
import { SimulatedGmail } from "../src/simulated.ts";
import { Store } from "../src/store.ts";

const gmail = new SimulatedGmail();
const store = new Store(":memory:");
/** Busy with somebody else's proof, so it never answers. */
const prover = { queue: 1, identify: () => new Promise(() => {}) };
const service = new Service({ store, prover, inbux: {}, lookup: gmail.lookup } as any);
const [maria, subject] = ["maria@gmail.com", "Send $20 to joanne@gmail.com"];
store.addPasskey("a1".repeat(16), Buffer.alloc(65), "phone");
store.link("a1".repeat(16), maria);

test("an email shows at once, also while the prover is busy", async () => {
  const request = await service.accept(gmail.send("Maria <ma.ria@gmail.com>", subject).raw);
  assert.ok(typeof request !== "string");
  void service.handle(request);
  const [seen] = service.awaited(maria, subject, 3).activity;
  assert.deepEqual([seen?.status, seen?.ready, seen?.who], ["waiting", false, "joanne@gmail.com"]);
});

test("says when the email came from a Gmail without an account", async () => {
  const mine = "Send $5 to joanne@gmail.com";
  assert.equal(service.awaited(maria, mine, 3).stray, false);
  const wrong = await service.accept(gmail.send("Maria <other@gmail.com>", mine).raw);
  assert.ok(typeof wrong !== "string");
  assert.equal(service.awaited(maria, mine, 3).stray, false);
  store.update(wrong.id, { status: "failed" });
  assert.equal(service.awaited(maria, mine, 3).stray, true);
  // Somebody with an account of their own is nobody's mistake.
  store.addPasskey("b2".repeat(16), Buffer.alloc(65), "other phone");
  store.link("b2".repeat(16), "other@gmail.com");
  assert.equal(service.awaited(maria, mine, 3).stray, false);
});

test("hurries only while somebody waits", () => {
  assert.equal(new Service({ store } as any).expecting, false);
  assert.equal(service.expecting, true);
});
