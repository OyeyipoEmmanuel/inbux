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

const LONGEST = 90 * 86_400;
/** What a date field holds: local time, to the minute. */
const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
/** The payer picks any date and time. The passkey approves it. */
export function deadline(usual: number, name = "Deadline") {
  const input = h("input", { type: "datetime-local", name: "deadline", required: true, "aria-label": name, oninput: () => { picked = true; } });
  const label = h("label", { class: "due" }, name, input);
  let picked = false;
  /** Both in seconds: what was picked elsewhere, and the deadline that this one must come after. */
  let [planned, after] = [0, 0];
  const last = () => Date.now() / 1000 + LONGEST;
  /** Asked for each time it is shown, so that the usual deadline counts from then. */
  const fresh = () => {
    const from = Math.max(Date.now() / 1000, after);
    input.min = local((from + 60) * 1000);
    input.max = local(last() * 1000);
    if (!picked) input.value = local((planned || Math.min(from + usual, last() - 60)) * 1000);
  };
  /** The chosen moment, in seconds. */
  const until = () => {
    const at = new Date(input.value).getTime() / 1000;
    if (Number.isNaN(at)) throw new Error("Pick a date and a time for the deadline.");
    if (at < Date.now() / 1000 + 60) throw new Error("Pick a deadline that is still ahead.");
    if (at <= after) throw new Error("Pick a later deadline than the one you have.");
    if (at > last()) throw new Error("Pick a deadline within 90 days.");
    return at;
  };
  return {
    input,
    get node() {
      fresh();
      return label;
    },
    fresh,
    /** Starts again from the usual deadline, or from one picked elsewhere. */
    reset(plan: number | null = null) {
      picked = false;
      planned = plan ?? 0;
      fresh();
    },
    comesAfter(seconds: number) {
      after = seconds;
      fresh();
    },
    until,
    /** How long that is from now, as the contract counts it. */
    seconds: () => Math.floor(until() - Date.now() / 1000),
  };
}
/** What the passkey signs to hold money: the email's digest and the time, as the contract builds it. */
export function held(digest: string, seconds: number) {
  const all = new Uint8Array(40);
  all.set(fromHex(digest));
  new DataView(all.buffer).setBigUint64(32, BigInt(seconds));
  return all;
}
/** What it signs to move a deadline: the deal and the new time. */
export function moved(deal: string, until: number) {
  const all = new DataView(new ArrayBuffer(16));
  all.setBigUint64(0, BigInt(deal));
  all.setBigUint64(8, BigInt(until));
  return new Uint8Array(all.buffer);
}

/** A deal to write once more, kept while the browser goes to the account page. */
export interface Again { amount: string; to: string; terms: string }
export const again = {
  keep: (a: Again) => sessionStorage.setItem("again", JSON.stringify(a)),
  take(): Again | undefined {
    const kept = sessionStorage.getItem("again");
    sessionStorage.removeItem("again");
    return kept ? JSON.parse(kept) : undefined;
  },
};
