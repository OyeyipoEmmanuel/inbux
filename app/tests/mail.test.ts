import assert from "node:assert/strict";
import { test } from "node:test";
import { dollars, parse } from "../src/command.ts";
import { mailboxOf, readMail } from "../src/dkim.ts";
import { letter } from "../src/letters.ts";
import { lull } from "../src/mailbox.ts";
import { SimulatedGmail } from "../src/simulated.ts";

const gmail = new SimulatedGmail();
const mail = gmail.send("Maria <maria@gmail.com>", "Send 20 USDC to joanne@gmail.com");
const text = mail.raw.toString();
const read = (raw: string) => readMail(Buffer.from(raw), gmail.lookup);

test("reads a signed email", async () => {
  const m = await read(text);
  assert.deepEqual(m.signed, mail.signed);
  assert.equal(m.from, "maria@gmail.com");
  assert.equal(m.subject, "Send 20 USDC to joanne@gmail.com");
});

test("unsigned additions change nothing", async () => {
  const m = await read("Received: by somewhere\r\n" + text);
  assert.deepEqual(m.digest, mail.digest);
});

test("refuses changed emails", async () => {
  const changes = {
    amount: text.replace("20 USDC", "2000 USDC"),
    recipient: text.replace("joanne@", "thief@"),
    sender: text.replace("<maria@", "<thief@"),
    "second subject above": "Subject: Send 2000 USDC to thief@gmail.com\r\n" + text,
    "second subject below": text.replace("Message-id:", "Subject: Send 2000 USDC to thief@gmail.com\r\nMessage-id:"),
    "second sender": "From: thief@gmail.com\r\n" + text,
    "other domain": text.replace("d=gmail.com", "d=thief.com"),
    "sender not signed twice": text.replace("mime-version:from:to", "mime-version:to"),
    "no signature": text.slice(0, text.indexOf("Dkim-signature")) + "\r\n\r\n",
    empty: "",
  };
  for (const [name, raw] of Object.entries(changes)) {
    assert.notEqual(raw, text, name);
    await assert.rejects(read(raw), { constructor: (await import("../src/dkim.ts")).BadMail }, name);
  }
});

test("understands subjects", () => {
  assert.deepEqual(parse("Send 20 USDC to Joanne@gmail.com"), { kind: "pay", amount: "20", units: 200_000_000n, to: "joanne@gmail.com" });
  assert.deepEqual(parse("send $20.50 to joanne@gmail.com"), { kind: "pay", amount: "$20.50", units: 205_000_000n, to: "joanne@gmail.com" });
  const g = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
  assert.deepEqual(parse(`Send 5 to ${g}`), { kind: "withdraw", amount: "5", units: 50_000_000n, to: g });
  assert.deepEqual(parse("Hold $200 for Joanne@gmail.com: Logo for ACME: blue"), { kind: "hold", amount: "$200", units: 2_000_000_000n, to: "joanne@gmail.com", terms: "Logo for ACME: blue" });
  assert.deepEqual(parse("hold 5 usdc for joanne@gmail.com"), { kind: "hold", amount: "5", units: 50_000_000n, to: "joanne@gmail.com", terms: "" });
  assert.equal(parse("Open account " + "a1".repeat(16))?.kind, "open");
  for (const s of ["", "hello", "Send 0 to a@gmail.com", "Send -5 to a@gmail.com", "Send 1,000 to a@gmail.com", "Send 5 EURC to a@gmail.com",
    "Send 20 USDC to a@yahoo.com", "Send 20 USDC to a@gmail.com now", "Re: Send 20 USDC to a@gmail.com", "Re: Hold 20 for a@gmail.com: x", "Hold 20 to a@gmail.com", "Hold 20 for a@gmail.com logo", "Hold 0 for a@gmail.com", "Open account a1"]) {
    assert.equal(parse(s), undefined, s);
  }
});

test("shows dollars", () => {
  assert.deepEqual([200_000_000n, 205_000_000n, 1n, 10_000_000_000n].map(dollars), ["$20", "$20.50", "$0.0000001", "$1,000"]);
});

test("letters escape what people write", () => {
  const { html } = letter({ to: "a@gmail.com", subject: "x", title: "<script>", lines: ['"><img src=x>'] });
  assert.ok(!html!.includes("<script>") && !html!.includes("<img"));
});

test("a plain letter is words only, and keeps its link", () => {
  const { html, text } = letter({ to: "a@gmail.com", subject: "x", title: "You have $20", lines: ["b@gmail.com sent it."], button: { text: "Open your account", url: "https://inbux.app" }, plain: true });
  assert.equal(html, undefined);
  assert.match(text, /You have \$20\n\nb@gmail\.com sent it\.\n\nOpen your account: https:\/\/inbux\.app/);
});

test("knows one mailbox by all its spellings", () => {
  assert.equal(mailboxOf(" J.oe+shop@Gmail.com "), "joe@gmail.com");
  for (const a of ["joe@yahoo.com", "joe", "@gmail.com", "+x@gmail.com", "a b@gmail.com", "a@b@gmail.com", `${"a".repeat(60)}@gmail.com`]) {
    assert.equal(mailboxOf(a), undefined, a);
  }
});

test("looks for mail sooner while somebody waits", async () => {
  const time = async (over: boolean) => {
    const start = Date.now();
    await lull(() => over, 20);
    return Date.now() - start;
  };
  assert.ok((await time(true)) < 100);
  assert.ok((await time(false)) >= 180);
});
