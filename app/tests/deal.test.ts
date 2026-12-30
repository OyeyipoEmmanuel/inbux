/** Deals by email: who said what, in which conversation, and that people hear of each step once. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { saysDone, typed } from "../src/body.ts";
import { bodyHash, readMail } from "../src/dkim.ts";
import type { Letter } from "../src/letters.ts";
import { date, Service } from "../src/service.ts";
import { SimulatedGmail } from "../src/simulated.ts";
import { STAGE, Store, type Deal } from "../src/store.ts";

const gmail = new SimulatedGmail();
const [maria, joanne] = ["maria@gmail.com", "joanne@gmail.com"];
const message = (type: string, body: string, more = "") => Buffer.from(`Subject: x\r\nContent-Type: ${type}\r\n${more}\r\n${body}`);

test("reads what a person typed, however it is packed", () => {
  const inner = 'Content-Type: multipart/alternative; boundary="in"\r\n\r\n--in\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n'
    + `${Buffer.from("Hi Maria,\r\nDone – here it is.\r\n\r\n> done\r\n").toString("base64")}\r\n--in\r\nContent-Type: text/html\r\n\r\n<p>x</p>\r\n--in--`;
  const cases: [Buffer, string[]][] = [
    [message("text/plain", "Done\r\n"), ["Done"]],
    [message("multipart/mixed; boundary=out", `--out\r\n${inner}\r\n--out\r\nContent-Type: image/png\r\n\r\nDone\r\n--out--`), ["Hi Maria,", "Done – here it is."]],
    [message("text/plain; charset=utf-8", "D=\r\none =E2=9C=93", "Content-Transfer-Encoding: quoted-printable\r\n"), ["Done ✓"]],
    [message("multipart/mixed; boundary=b", "--b\r\n\r\ndone\r\n--b--"), ["done"]],
    [message("text/html", "<p>Done</p>"), []],
    [message("text/plain; charset=nonsense", "Done"), ["Done"]],
    [Buffer.from(""), []],
  ];
  for (const [raw, lines] of cases) assert.deepEqual(typed(raw), lines);
});
test("only the word at the start of a line means done", () => {
  for (const l of ["Done", "done!", "DONE, see attached", "Done."]) assert.ok(saysDone(["Hi,", l]), l);
  for (const l of ["Not done yet", "Almost done", "Donetsk", "I am done"]) assert.ok(!saysDone([l]), l);
});
test("counts the body as RFC 6376 does", () => {
  // The hash of an empty body, and spaces that do not matter.
  assert.equal(bodyHash(Buffer.from("A: b\r\n\r\n\r\n\r\n")), "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
  assert.equal(bodyHash(Buffer.from("A: b\r\n\r\n a \t b  \r\n\r\n\r\n")), bodyHash(Buffer.from("A: b\r\n\r\n a b\r\n")));
  assert.notEqual(bodyHash(Buffer.from("A: b\r\n\r\nab\r\n")), bodyHash(Buffer.from("A: b\r\n\r\na b\r\n")));
});
test("a changed text is noticed, and the signature still counts for the rest", async () => {
  const { raw } = gmail.send(joanne, "Re: x", { text: "Not yet", references: ["<a@x>", "<b@x>"] });
  const honest = await readMail(raw, gmail.lookup);
  assert.deepEqual([honest.whole, honest.references], [true, ["<a@x>", "<b@x>"]]);
  assert.equal((await readMail(Buffer.from(raw.toString().replace("Not yet", "Done")), gmail.lookup)).whole, false);
  await assert.rejects(readMail(Buffer.from(raw.toString().replace("References:<a@x>", "References:<c@x>")), gmail.lookup));
});

/** A contract that only counts, and a prover that agrees with everything. */
function world() {
  const store = new Store(":memory:");
  const letters: Letter[] = [];
  const calls: string[] = [];
  const chain = { stage: 0, until: Math.floor(Date.now() / 1000) + 3600 };
  const accounts = new Set([maria, joanne]);
  const inbux = {
    deployment: { delay: 7 * 86_400, passphrase: "p", contract: "c", site: "s" },
    read: async (what: string, { id }: any) => (what === "deal" ? { ...chain } : what === "account" && accounts.has(Buffer.from(id).toString()) ? { balance: 10n ** 12n } : undefined),
    call: async (name: string, args: any) => {
      calls.push(name);
      if (name === "more_time") chain.until = Number(args.until);
      if (name === "deliver") Object.assign(chain, { stage: 1, until: chain.until + 7 * 86_400 });
      if (name === "release" || name === "settle") Object.assign(chain, { stage: 3, until: 0 });
      return { hash: `tx-${name}`, value: 7n };
    },
  };
  const zero = "00".repeat(32);
  const prover = {
    queue: 0, identify: async (address: string) => ({ address, code: "", id: Buffer.from(address).toString("hex") }),
    prove: async () => ({ public: [zero, zero, zero, zero], tail: "", proof: { a: "", b: "", c: "" } }),
  };
  const service = new Service({ store, inbux, prover, lookup: gmail.lookup, url: "https://inbux.app", address: "pay@inbux.app", send: async (l: Letter) => letters.push(l) } as any);
  return { store, letters, calls, chain, accounts, service };
}
const approval = { authenticator_data: Buffer.alloc(1), client_data: Buffer.alloc(1), signature: Buffer.alloc(1), expires: 1n };
/** Maria holds $200 for Joanne. */
async function deal() {
  const w = world();
  const { raw } = gmail.send(maria, `Hold $200 for ${joanne}: Logo`);
  assert.equal(await w.service.receive(raw), "hold: waiting");
  const [r] = w.service.activity(maria).activity;
  w.letters.length = 0;
  for (const time of [undefined, 0, -5, 1.5, "3600", 90 * 86_400 + 1]) await assert.rejects(w.service.approve(r!.id, approval, time), /another deadline/);
  await w.service.approve(r!.id, approval, 3600);
  const d = w.store.deal(r!.id)!;
  const reply = (from: string, text: string, references = [d.thread, "<ours@gmail.com>"]) => w.service.receive(gmail.send(from, `Re: ${d.subject}`, { text, references }).raw);
  return { ...w, d, reply };
}
const stage = (store: Store, d: Deal) => store.deal(d.id)!.stage;

test("a deal is made, delivered by reply and paid, and both hear of each step once", async () => {
  const { store, letters, calls, service, d, reply } = await deal();
  assert.deepEqual([d.number, d.terms, d.units, d.recipient], ["7", "Logo", "2000000000", joanne]);
  // Both find it in Maria's conversation, and Joanne's answer reaches Maria too.
  assert.deepEqual(letters.map((l) => [l.to, l.replyTo, l.copyTo]), [[maria, d.thread, joanne], [joanne, d.thread, maria]]);
  assert.match(letters[1]!.text, /\$200 is held for you[\s\S]*for: Logo[\s\S]*word Done/);

  letters.length = 0;
  assert.equal(await reply(joanne, "Done, see attached"), "reply: done");
  assert.equal(stage(store, d), STAGE.delivered);
  assert.deepEqual(letters.map((l) => l.to), [maria, joanne]);
  await service.step(d.id, "release", approval);
  assert.equal(stage(store, d), STAGE.paid);
  assert.equal(letters.length, 4);
  assert.deepEqual(calls, ["hold", "deliver", "release"]);
  assert.deepEqual(JSON.parse(store.deal(d.id)!.history).map((x: any) => [x[0], x[2]]), [[0, "tx-hold"], [1, "tx-deliver"], [3, "tx-release"]]);
  await assert.rejects(service.step(d.id, "release", approval), /already moved on/);
});
test("talking in the conversation moves nothing", async () => {
  const { store, letters, calls, d, reply } = await deal();
  letters.length = 0;
  for (const [from, text] of [[maria, "Done"], ["thief@gmail.com", "Done"], [joanne, "Thanks, I will start tomorrow"], [joanne, "Almost done"]] as const) {
    assert.equal(await reply(from, text), "ignored: conversation", `${from}: ${text}`);
  }
  // Joanne was told once how to deliver. Nobody else got an answer.
  assert.deepEqual(letters.map((l) => [l.to, l.parts.title]), [[joanne, "Is it finished?"]]);
  assert.equal(await reply(joanne, "Done", ["<elsewhere@mail.gmail.com>"]), "failed: Write the whole request in the subject, like this: Send $20 to name@gmail.com");
  assert.deepEqual([stage(store, d), calls], [STAGE.working, ["hold"]]);
});
test("a reply waits for its sender's account", async () => {
  const { store, accounts, calls, service, d, reply } = await deal();
  accounts.delete(joanne);
  assert.equal(await reply(joanne, "Done"), "reply: paused");
  assert.equal(service.dealView(d.id)!.paused, true);
  accounts.add(joanne);
  await (service as any).welcome(store.paused(joanne)[0], { address: joanne, id: "", code: "" });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([stage(store, d), calls.includes("deliver")], [STAGE.delivered, true]);
});
test("time decides when people do not", async () => {
  const { store, letters, chain, calls, service, d, reply } = await deal();
  await service.settle();
  assert.deepEqual(calls, ["hold"]);
  await reply(joanne, "Done");
  letters.length = 0;
  store.moveDeal(d.id, 0, 0, null);
  store.moveDeal(d.id, 1, 1000, null);
  chain.until = 1000;
  await service.settle();
  await service.settle();
  assert.equal(calls.filter((c) => c === "settle").length, 1);
  assert.deepEqual([stage(store, d), letters.map((l) => l.to)], [STAGE.paid, [maria, joanne]]);
});
test("a deal's page tells strangers nothing about passkeys", async () => {
  const { service, d } = await deal();
  assert.equal(service.dealView("nothing"), undefined);
  const view = service.dealView(d.id)!;
  assert.deepEqual([view.role, service.dealView(d.id, maria)!.role, service.dealView(d.id, joanne)!.role], [null, "payer", "worker"]);
  assert.ok(!("credentials" in view));
});
test("the payer gives more time, only later, and both hear of it once", async () => {
  const { store, letters, calls, service, d } = await deal();
  letters.length = 0;
  for (const until of [undefined, "9", d.until, d.until - 60, d.until + 0.5]) await assert.rejects(service.step(d.id, "more_time", approval, until), /later deadline/);
  await assert.rejects(service.step(d.id, "more_time", approval, d.until + 91 * 86_400), /within 90 days/);
  await service.step(d.id, "more_time", approval, d.until + 86_400);
  assert.deepEqual([calls, store.deal(d.id)!.until, stage(store, d)], [["hold", "more_time"], d.until + 86_400, STAGE.working]);
  assert.deepEqual(letters.map((l) => [l.to, l.parts.title]), [[maria, `${joanne} has more time`], [joanne, "You have more time"]]);
  await service.settle();
  assert.equal(letters.length, 2);
  store.moveDeal(d.id, 1, d.until, null);
  await assert.rejects(service.step(d.id, "more_time", approval, d.until + 2 * 86_400), /has passed/);
});
test("emails tell each person's own time", async () => {
  // 11:05 in London is 12:05 in Lagos and 06:05 in New York.
  const time = Date.UTC(2026, 11, 30, 11, 5) / 1000;
  assert.deepEqual([date(time), date(time, "Africa/Lagos"), date(time, "America/New_York")],
    ["30 Dec 2026, 11:05 (UTC)", "30 Dec 2026, 12:05 (Lagos time)", "30 Dec 2026, 06:05 (New York time)"]);
  const { store, letters, service, d } = await deal();
  const last = () => letters.slice(-2).map((l) => /\((.+? time|UTC)\)/.exec(l.text)?.[1]);
  assert.deepEqual(last(), ["UTC", "UTC"]);
  store.addPasskey("m", Buffer.from("m"), "cm", "Africa/Lagos");
  store.link("m", maria);
  await service.step(d.id, "more_time", approval, d.until + 60);
  // Joanne has no account, so she gets Maria's time, by name.
  assert.deepEqual(last(), ["Lagos time", "Lagos time"]);
  store.addPasskey("j", Buffer.from("j"), "cj");
  store.link("j", joanne);
  store.moveTo("j", "Asia/Tokyo");
  await service.step(d.id, "more_time", approval, d.until + 120);
  assert.deepEqual(last(), ["Lagos time", "Tokyo time"]);
});
test("the deadline picked with the email waits at the approval", async () => {
  const { service, letters } = world();
  const subject = `Hold $200 for ${joanne}: Logo`;
  const until = Math.floor(Date.now() / 1000) + 7200;
  for (const [s, u] of [["Send $5 to a@gmail.com", until], [5, until], [subject, 5], [subject, "x"], [subject, until + 91 * 86_400]]) assert.throws(() => service.plan(maria, s, u));
  service.plan(maria, subject, until);
  // Somebody else's plan for the same words does not count.
  service.plan(joanne, subject, until + 60);
  await service.receive(gmail.send(maria, subject).raw);
  const [r] = service.activity(maria).activity;
  assert.deepEqual([r!.deadline, service.view(r!.id)!.deadline], [until, until]);
  assert.match(letters[0]!.text, /They have until/);
});
