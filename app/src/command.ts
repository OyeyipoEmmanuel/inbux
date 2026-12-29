/** Understands the subject line. The contract reads it again and has the last word. */
export type Command =
  | { kind: "open" | "recover"; code: string }
  | { kind: "pay"; amount: string; units: bigint; to: string }
  | { kind: "hold"; amount: string; units: bigint; to: string; terms: string }
  | { kind: "withdraw"; amount: string; units: bigint; to: string };

const UNIT = 7;

/** "20", "$20" or "20.50" in the token's smallest unit. */
export function units(amount: string): bigint | undefined {
  const m = /^\$?(\d+)(?:\.(\d{1,7}))?$/.exec(amount);
  if (!m || amount.length > 12) return;
  const n = BigInt(m[1]! + (m[2] ?? "").padEnd(UNIT, "0"));
  return n > 0n ? n : undefined;
}

export const dollars = (n: bigint) => {
  const [whole, rest] = [n / 10n ** 7n, (n % 10n ** 7n).toString().padStart(UNIT, "0").replace(/0+$/, "")];
  return `$${whole.toLocaleString("en-US")}${rest && "." + rest.padEnd(2, "0")}`;
};

export function parse(subject: string): Command | undefined {
  const text = subject.toLowerCase();
  const account = /^(open|recover) account ([0-9a-f]{32})$/.exec(text);
  if (account) return { kind: account[1] as "open" | "recover", code: account[2]! };
  const hold = /^hold (\S+)(?: usdc)? for ([^@\s]+@gmail\.com)(?::(.*))?$/.exec(text);
  if (hold) {
    const [, amount, to, terms = ""] = hold as unknown as [string, string, string, string?];
    const n = units(amount);
    // Cut from the original, so that it keeps its capitals.
    return n ? { kind: "hold", amount, units: n, to, terms: subject.slice(subject.length - terms.length).trim() } : undefined;
  }
  const send = /^send (\S+)(?: usdc)? to (\S+)$/.exec(text);
  if (!send) return;
  const [, amount, to] = send as unknown as [string, string, string];
  const n = units(amount);
  if (!n) return;
  if (/^[^@\s]+@gmail\.com$/.test(to)) return { kind: "pay", amount, units: n, to };
  if (/^(?:[gc][a-z2-7]{55}|m[a-z2-7]{68})$/.test(to)) return { kind: "withdraw", amount, units: n, to: to.toUpperCase() };
}
