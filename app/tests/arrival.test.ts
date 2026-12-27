/** What the owner sees between pressing Send and the proof. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Letter } from "../src/letters.ts";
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

test("tells people with an account in the thread that opened it", async () => {
  const sent: Letter[] = [];
  const teller = new Service({ store, url: "https://inbux.app", send: async (l: Letter) => sent.push(l) } as any);
  const pay = async (to: string) => {
    const r = await service.accept(gmail.send(`Maria <${maria}>`, `Send $7 to ${to}`).raw);
    assert.ok(typeof r !== "string");
    // Private, because only a settled payment may lead here.
    await (teller as any).finish(r, { hash: "ab" });
    return sent.at(-1)!;
  };
  const stranger = await pay("new@gmail.com");
  assert.deepEqual([stranger.to, stranger.replyTo, stranger.subject], ["new@gmail.com", undefined, `${maria} sent you $7`]);

  const opening = await service.accept(gmail.send("Jo <jo@gmail.com>", `Open account ${"c3".repeat(16)}`).raw);
  assert.ok(typeof opening !== "string" && opening.message_id);
  store.update(opening.id, { status: "done" });
  const known = await pay("jo@gmail.com");
  assert.deepEqual([known.to, known.replyTo, known.subject], ["jo@gmail.com", opening.message_id, `Re: ${opening.subject}`]);
  assert.match(known.text, /You have \$7[\s\S]*It is already in your account/);
});
