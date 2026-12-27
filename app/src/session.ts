/** Signing in to the website with a passkey. This only shows an account; it cannot move money. */
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { sha256 } from "./files.ts";

const FIVE_MINUTES = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MOST = 10_000;

/** A map whose entries disappear after a while. */
export class Expiring<T> {
  private entries = new Map<string, { value: T; until: number }>();
  private life: number;
  constructor(life: number) {
    this.life = life;
  }
  set(key: string, value: T) {
    this.entries.delete(key);
    this.entries.set(key, { value, until: Date.now() + this.life });
    // Entries are in order of age, so the first ones go first.
    for (const [k, e] of this.entries) {
      if (e.until > Date.now() && this.entries.size <= MOST) break;
      this.entries.delete(k);
    }
  }
  get(key: string): T | undefined {
    const e = this.entries.get(key);
    return e && e.until > Date.now() ? e.value : undefined;
  }
  /** Changes the value but not when it ends. */
  replace(key: string, value: T) {
    const e = this.entries.get(key);
    if (e) e.value = value;
  }
  delete(key: string) {
    return this.entries.delete(key);
  }
}

export interface Assertion {
  authenticatorData: Buffer;
  clientData: Buffer;
  /** r and s, 32 bytes each. */
  signature: Buffer;
}

export class Sessions {
  private challenges = new Expiring<true>(FIVE_MINUTES);
  private sessions = new Expiring<string>(DAY);
  private origin: string;
  constructor(origin: string) {
    this.origin = origin;
  }

  challenge(): string {
    const c = randomBytes(32).toString("base64url");
    this.challenges.set(c, true);
    return c;
  }

  /** Whether `passkey` signed one of our challenges, on our website. */
  check(passkey: Uint8Array, a: Assertion): boolean {
    let client: { type?: string; challenge?: string; origin?: string };
    try {
      client = JSON.parse(a.clientData.toString());
    } catch {
      return false;
    }
    const site = new URL(this.origin).hostname;
    if (client.type !== "webauthn.get" || client.origin !== this.origin) return false;
    if (!client.challenge || !this.challenges.get(client.challenge)) return false;
    this.challenges.delete(client.challenge);
    if (!a.authenticatorData.subarray(0, 32).equals(sha256(site)) || (a.authenticatorData[32]! & 5) !== 5) return false;
    const point = Buffer.from(passkey);
    const [x, y] = [point.subarray(1, 33), point.subarray(33)].map((b) => b.toString("base64url")) as [string, string];
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x, y }, format: "jwk" });
    const signed = Buffer.concat([a.authenticatorData, sha256(a.clientData)]);
    return verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, a.signature);
  }

  /** `code` names the passkey that signed in. */
  start(code: string): string {
    const token = randomBytes(32).toString("base64url");
    this.sessions.set(token, code);
    return token;
  }
  who(token: string | undefined) {
    return token ? this.sessions.get(token) : undefined;
  }
  end(token: string) {
    this.sessions.delete(token);
  }
}

const LOCAL = ["127.0.0.1", "::1"];

/**
 * Who is asking, for the limits. Our own web server passes the visitor's address on, in the last
 * place; from anyone else that header could say anything. One IPv6 home has 2^64 addresses, so
 * those count as one visitor.
 */
export function visitor(peer = "", forwarded = ""): string {
  const plain = (ip: string) => ip.trim().replace(/^::ffff:(?=[\d.]+$)/i, "");
  const ip = (LOCAL.includes(plain(peer)) && plain(forwarded.split(",").at(-1)!)) || plain(peer);
  if (!ip.includes(":")) return ip;
  const [start = "", end] = ip.split("::");
  const [a, b] = [start, end ?? ""].map((part) => part.split(":").filter(Boolean)) as [string[], string[]];
  const zeros = end === undefined ? 0 : Math.max(0, 8 - a.length - b.length);
  return [...a, ...Array<string>(zeros).fill("0"), ...b].slice(0, 4).join(":");
}

/** Allows `most` uses per key and hour. */
export class Limiter {
  private uses = new Expiring<number>(60 * 60 * 1000);
  private most: number;
  constructor(most: number) {
    this.most = most;
  }
  allow(key: string): boolean {
    const n = this.uses.get(key) ?? 0;
    if (n >= this.most) return false;
    if (n === 0) this.uses.set(key, 1);
    else this.uses.replace(key, n + 1);
    return true;
  }
}
