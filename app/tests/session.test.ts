import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { test } from "node:test";
import { sha256 } from "../src/files.ts";
import { Limiter, Sessions, visitor } from "../src/session.ts";
import { compact } from "../web/passkey.ts";

const ORIGIN = "https://inbux.app";
const device = () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = createPublicKey(privateKey).export({ format: "jwk" });
  const passkey = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
  const answer = (challenge: string, { origin = ORIGIN, site = "inbux.app", flags = 5, type = "webauthn.get" } = {}) => {
    const clientData = Buffer.from(JSON.stringify({ type, challenge, origin }));
    const authenticatorData = Buffer.concat([sha256(site), Buffer.from([flags, 0, 0, 0, 0])]);
    const der = sign("sha256", Buffer.concat([authenticatorData, sha256(clientData)]), privateKey);
    return { clientData, authenticatorData, signature: Buffer.from(compact(der)) };
  };
  return { passkey, answer };
};

test("signing in needs the right passkey, website and a fresh challenge", () => {
  const sessions = new Sessions(ORIGIN);
  const [mine, other] = [device(), device()];
  const challenge = sessions.challenge();
  assert.ok(sessions.check(mine.passkey, mine.answer(challenge)));
  assert.ok(!sessions.check(mine.passkey, mine.answer(challenge)), "the same challenge again");
  const refused = {
    "another passkey": () => other.answer(sessions.challenge()),
    "another website": () => mine.answer(sessions.challenge(), { origin: "https://thief.app" }),
    "another website's passkey": () => mine.answer(sessions.challenge(), { site: "thief.app" }),
    "no fingerprint": () => mine.answer(sessions.challenge(), { flags: 1 }),
    "making a passkey": () => mine.answer(sessions.challenge(), { type: "webauthn.create" }),
    "a challenge we never gave": () => mine.answer("AAAA"),
  };
  for (const [name, answer] of Object.entries(refused)) assert.ok(!sessions.check(mine.passkey, answer()), name);
});

test("sessions belong to one address and can end", () => {
  const sessions = new Sessions(ORIGIN);
  const token = sessions.start("maria@gmail.com");
  assert.equal(sessions.who(token), "maria@gmail.com");
  assert.equal(sessions.who("guess"), undefined);
  sessions.end(token);
  assert.equal(sessions.who(token), undefined);
});

test("limits count per key", () => {
  const limit = new Limiter(2);
  assert.deepEqual(["a", "a", "a", "b"].map((k) => limit.allow(k)), [true, true, false, true]);
});

test("signatures become the 64 bytes that Stellar takes", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const half = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n;
  // Enough tries to meet short numbers and high ones.
  for (let i = 0; i < 1000; i++) {
    const data = Buffer.from(String(i));
    const raw = Buffer.from(compact(sign("sha256", data, privateKey)));
    assert.ok(verify("sha256", data, { key: publicKey, dsaEncoding: "ieee-p1363" }, raw));
    assert.ok(BigInt("0x" + raw.subarray(32).toString("hex")) <= half);
  }
});

test("tells visitors behind our web server apart", () => {
  assert.equal(visitor("127.0.0.1", "203.0.113.7"), "203.0.113.7");
  assert.equal(visitor("::ffff:127.0.0.1", "1.1.1.1, 203.0.113.7"), "203.0.113.7");
  assert.equal(visitor("::1"), "0:0:0:0");
  // Anyone else could write what they like there.
  assert.equal(visitor("198.51.100.4", "203.0.113.7"), "198.51.100.4");
});

test("counts one IPv6 network as one visitor", () => {
  assert.equal(visitor("::1", "2001:db8:1:2:3:4:5:6"), "2001:db8:1:2");
  assert.equal(visitor("::1", "2001:db8:1:2::9"), "2001:db8:1:2");
  assert.equal(visitor("::1", "2001:db8::9"), "2001:db8:0:0");
});
