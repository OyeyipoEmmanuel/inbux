/** Deals: money that is held until the work is done. Shared by the pages that show them. */
import { fromHex } from "./passkey.ts";
import { h } from "./ui.ts";

export interface Deal {
  id: string;
  /** 0 working, 1 delivered, 2 disputed, 3 paid, 4 returned: as in the contract. */
  stage: number;
  /** The deadline, or when a delivery is paid by itself, in seconds. */
  until: number;
  incoming: boolean;
  terms: string;
  amount: string;
  who: string;
}

/** The name in front of the @, without the digits that keep practice addresses apart. */
export const short = (who: string) => who.split("@")[0]!.replace(/(?<=.)[0-9a-f]{16}$/, "");

const UNITS = [[86_400, "day"], [3600, "hour"], [60, "minute"]] as const;
/** "7 days", "3 minutes" */
export function span(seconds: number): string {
  const [size, name] = UNITS.find(([s]) => seconds >= s) ?? UNITS[2];
  const n = Math.max(1, Math.round(seconds / size));
  return `${n} ${name}${n === 1 ? "" : "s"}`;
}
export const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Where a deal is, for the person who looks at it. */
export const place = (d: Deal) =>
  [d.incoming ? `Deliver before ${day(d.until)}` : `Due ${day(d.until)}`, d.incoming ? "Waiting for them to look" : "Pay or object",
    "Locked until you agree", d.incoming ? "You were paid" : "Paid", d.incoming ? "Went back to them" : "You have it back"][d.stage]!;

/** The choice of a deadline. The passkey approves it together with the email. */
export function deadline(choices: number[]) {
  const select = h("select", { name: "deadline" }, [...choices].sort((a, b) => a - b).map((s) =>
    h("option", { value: String(s), ...(s === choices[0] && { selected: true }) }, span(s))));
  return { node: h("label", { class: "due" }, "Time to deliver", select), seconds: () => Number(select.value) };
}
/** What the passkey signs to hold money: the email's digest and the time, as the contract builds it. */
export function held(digest: string, seconds: number) {
  const all = new Uint8Array(40);
  all.set(fromHex(digest));
  new DataView(all.buffer).setBigUint64(32, BigInt(seconds));
  return all;
}
