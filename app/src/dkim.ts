/**
 * Reads the signature Gmail puts on every email (DKIM, RFC 6376) and rebuilds the exact
 * bytes it signed. Only the signed headers are ever trusted.
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { sha256 } from "./files.ts";

export class BadMail extends Error {}

export interface SignedMail {
  /** What Gmail signed: the canonical headers. */
  signed: Buffer;
  digest: Buffer;
  signature: Buffer;
  modulus: Buffer;
  /** Unix seconds. */
  time: number;
  from: string;
  to: string;
  subject: string;
  messageId: string;
  /** Message-IDs of the emails before this one in the conversation. */
  references: string[];
  /** Whether the text and attachments are the ones that were signed too. */
  whole: boolean;
}

/** Finds the public key a selector names. */
export type KeyLookup = (selector: string) => Promise<KeyObject>;

const cache = new Map<string, { key: KeyObject; until: number }>();
export const gmailKey: KeyLookup = async (selector) => {
  // Anyone can write anything here, and a name that DNS cannot hold is not Gmail's.
  if (!/^[a-z0-9_-]{1,63}$/i.test(selector)) throw new BadMail("Gmail has no key by that name");
  const known = cache.get(selector);
  if (known && known.until > Date.now()) return known.key;
  const records = await resolveTxt(`${selector}._domainkey.gmail.com`).catch((e) => {
    // Any other failure is on our side, so the email must be tried again later.
    if (e.code === "ENOTFOUND" || e.code === "ENODATA") return [];
    throw e;
  });
  const p = records.map((r) => r.join("")).join("").match(/(?:^|;)\s*p=([A-Za-z0-9+/=\s]+)/)?.[1];
  if (!p) throw new BadMail("Gmail does not publish the key this email was signed with");
  if (cache.size > 100) cache.clear();
  const key = createPublicKey({ key: Buffer.from(p, "base64"), format: "der", type: "spki" });
  cache.set(selector, { key, until: Date.now() + 60 * 60 * 1000 });
  return key;
};

export const modulusOf = (key: KeyObject) => Buffer.from(key.export({ format: "jwk" }).n!, "base64url");

const relaxed = (value: string) => value.replace(/\r?\n/g, "").replace(/[ \t]+/g, " ").trim();

/** SHA-256 of an email's body the way the signature counts it (relaxed). */
export function bodyHash(raw: Buffer): string {
  const text = raw.toString("latin1");
  const gap = /\r?\n\r?\n/.exec(text);
  const lines = (gap ? text.slice(gap.index + gap[0].length) : "").split(/\r?\n/).map((l) => l.replace(/[ \t]+/g, " ").replace(/ $/, ""));
  while (lines.at(-1) === "") lines.pop();
  return sha256(Buffer.from(lines.map((l) => `${l}\r\n`).join(""), "latin1")).toString("base64");
}

function tags(value: string): Record<string, string> {
  const pairs = relaxed(value).split(";").map((t) => t.trim()).filter(Boolean);
  return Object.fromEntries(
    pairs.map((t) => {
      const i = t.indexOf("=");
      return [t.slice(0, i).trim(), t.slice(i + 1).trim()];
    }),
  );
}

/**
 * One mailbox has many spellings: `J.oe+shop@Gmail.com` is `joe@gmail.com`. Undefined if it is not Gmail.
 * The prover decides with the same rules, but it may be busy, and the owner is watching.
 */
export function mailboxOf(address: string): string | undefined {
  const [, local, domain] = /^([^@]*)@(.*)$/s.exec(address.trim().toLowerCase()) ?? [];
  if (domain !== "gmail.com" || address.trim().length > 64) return;
  const name = local!.split("+")[0]!.replaceAll(".", "");
  return /^[!-~]+$/.test(name) && !/[<>",()]/.test(name) ? `${name}@${domain}` : undefined;
}

/** The address in a From header, where it always comes last. */
export const addressIn = (from: string) => (from.endsWith(">") ? from.slice(from.lastIndexOf("<") + 1, -1) : from);

export async function readMail(raw: Buffer, lookup: KeyLookup = gmailKey): Promise<SignedMail> {
  const head = raw.toString("latin1").split(/\r?\n\r?\n/, 1)[0]!;
  const headers = head.split(/\r?\n(?![ \t])/).map((line) => {
    const i = line.indexOf(":");
    return { name: line.slice(0, i).trim().toLowerCase(), value: line.slice(i + 1) };
  });

  const own = headers.find((h) => h.name === "dkim-signature" && tags(h.value).d?.toLowerCase() === "gmail.com");
  if (!own) throw new BadMail("This email was not signed by Gmail");
  const t = tags(own.value);
  const names = (t.h ?? "").split(":").map((n) => n.trim().toLowerCase());
  if (t.a !== "rsa-sha256" || !t.c?.startsWith("relaxed") || !t.s || !t.b || !t.t) {
    throw new BadMail("Gmail signed this email in a way we do not know");
  }
  // Signing these twice is how Gmail makes sure nobody can add a second one.
  for (const n of ["from", "subject"]) {
    if (names.filter((x) => x === n).length < 2) throw new BadMail(`The ${n} is not fully signed`);
    if (headers.filter((h) => h.name === n).length !== 1) throw new BadMail(`The email needs exactly one ${n}`);
  }

  // Repeated names count from the bottom; names with nothing left are skipped.
  const left = [...headers];
  const picked: { name: string; value: string }[] = [];
  for (const name of names) {
    const i = left.findLastIndex((h) => h.name === name);
    if (i >= 0) picked.push(...left.splice(i, 1).map((h) => ({ name, value: relaxed(h.value) })));
  }
  const unsigned = relaxed(own.value).replace(/((?:^|;)\s*b=)[^;]*/, "$1").trimEnd();
  const signed = Buffer.from(
    picked.map((h) => `${h.name}:${h.value}\r\n`).join("") + `dkim-signature:${unsigned}`,
    "latin1",
  );
  const signature = Buffer.from(t.b.replace(/\s/g, ""), "base64");
  const key = await lookup(t.s);
  if (!verify("sha256", signed, key, signature)) throw new BadMail("Gmail's signature does not match this email");

  const get = (name: string) => picked.find((h) => h.name === name)?.value ?? "";
  return {
    signed,
    digest: sha256(signed),
    signature,
    modulus: modulusOf(key),
    time: Number(t.t),
    from: addressIn(get("from")),
    to: get("to"),
    subject: get("subject"),
    messageId: get("message-id"),
    references: get("references").split(" ").filter(Boolean),
    whole: t.c.endsWith("/relaxed") && !t.l && bodyHash(raw) === t.bh?.replace(/\s/g, ""),
  };
}
