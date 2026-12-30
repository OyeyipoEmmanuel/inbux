/** What the server remembers. Losing it loses no money: balances live in the contract. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Status = "waiting" | "sending" | "unconfirmed" | "done" | "failed" | "paused";
export interface Request {
  id: string;
  kind: "open" | "recover" | "pay" | "withdraw" | "hold" | "reply" | "unknown";
  status: Status;
  /** Hex. Each email makes one request. */
  digest: string;
  sender: string;
  recipient: string | null;
  amount: string | null;
  units: string | null;
  subject: string;
  message_id: string;
  signed: Uint8Array;
  signature: Uint8Array;
  modulus: Uint8Array;
  time: number;
  proof: string | null;
  tx: string | null;
  error: string | null;
  gift: string | null;
  /** When each step happened, as JSON. */
  times: string;
  /** The approval that was used, as JSON. */
  approval: string | null;
  /** The network resources of the sent call, reused to show a changed copy failing. */
  resources: string | null;
  /** The deal a reply is about. */
  deal: string | null;
}
/** The stages of a deal, numbered as in the contract. */
export const STAGE = { working: 0, delivered: 1, disputed: 2, paid: 3, returned: 4 } as const;
export interface Deal {
  /** The id of the request that made it. Not its number, which anyone could guess. */
  id: string;
  number: string;
  sender: string;
  recipient: string;
  units: string;
  subject: string;
  terms: string;
  /** Message-ID of the email that made it. */
  thread: string;
  stage: number;
  until: number;
  /** What happened and when, as JSON: [stage, time, transaction][]. */
  history: string;
  /** Whether the worker was told how to say that they are done. */
  hinted: number;
}
export interface Gift {
  number: string;
  sender: string;
  recipient: string;
  units: string;
  status: "waiting" | "collected" | "returned";
}

export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS passkeys (code TEXT PRIMARY KEY, passkey BLOB NOT NULL, credential TEXT NOT NULL, address TEXT, funded INTEGER NOT NULL DEFAULT 0, zone TEXT);
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, sender TEXT NOT NULL,
        recipient TEXT, amount TEXT, units TEXT, subject TEXT NOT NULL, message_id TEXT NOT NULL, signed BLOB NOT NULL,
        signature BLOB NOT NULL, modulus BLOB NOT NULL, time INTEGER NOT NULL, proof TEXT, tx TEXT, error TEXT, gift TEXT,
        times TEXT NOT NULL, approval TEXT, resources TEXT, deal TEXT);
      CREATE INDEX IF NOT EXISTS by_recipient ON requests (recipient, time);
      CREATE INDEX IF NOT EXISTS by_sender ON requests (sender, time);
      CREATE TABLE IF NOT EXISTS recoveries (address TEXT PRIMARY KEY, code TEXT NOT NULL, ready_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS gifts (number TEXT PRIMARY KEY, sender TEXT NOT NULL, recipient TEXT NOT NULL, units TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deals (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, sender TEXT NOT NULL, recipient TEXT NOT NULL, units TEXT NOT NULL, subject TEXT NOT NULL,
        terms TEXT NOT NULL, thread TEXT NOT NULL, stage INTEGER NOT NULL, until INTEGER NOT NULL, history TEXT NOT NULL, hinted INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS by_thread ON deals (thread);
      CREATE TABLE IF NOT EXISTS plans (sender TEXT NOT NULL, subject TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (sender, subject));
    `);
    // A database from before deals, or from before time zones.
    for (const [table, column] of [["requests", "deal"], ["passkeys", "zone"]] as const) {
      const known = this.db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column);
      if (!known) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
    }
  }

  /** False if this email was seen before. */
  add(r: Request): boolean {
    const names = Object.keys(r);
    const sql = `INSERT OR IGNORE INTO requests (${names}) VALUES (${names.map((n) => ":" + n)})`;
    return this.db.prepare(sql).run(r as any).changes === 1;
  }
  request(id: string) {
    return this.db.prepare("SELECT * FROM requests WHERE id = ?").get(id) as unknown as Request | undefined;
  }
  update(id: string, change: Partial<Request>) {
    const set = Object.keys(change).map((n) => `${n} = :${n}`);
    this.db.prepare(`UPDATE requests SET ${set} WHERE id = :id`).run({ ...change, id } as any);
  }
  /** Remembers when a step of a request happened. */
  mark(id: string, step: string) {
    this.db.prepare("UPDATE requests SET times = json_set(times, ?, ?) WHERE id = ?").run(`$.${step}`, Date.now(), id);
  }
  /** The newest requests a person made, and payments they received. */
  activity(address: string) {
    const sql = `SELECT * FROM requests WHERE (sender = :a AND (kind IN ('pay', 'withdraw') OR (kind = 'hold' AND status != 'done')) AND units IS NOT NULL)
      OR (recipient = :a AND kind = 'pay' AND status = 'done') ORDER BY time DESC LIMIT 30`;
    return this.db.prepare(sql).all({ a: address }) as unknown as Request[];
  }
  /** Moves a request on only if it is still where we think it is. */
  claim(id: string, from: Status, to: Status): boolean {
    return this.db.prepare("UPDATE requests SET status = ? WHERE id = ? AND status = ?").run(to, id, from).changes === 1;
  }
  inStatus(status: Status) {
    return this.db.prepare("SELECT * FROM requests WHERE status = ?").all(status) as unknown as Request[];
  }
  /** Emails that came after `time` and whose proof never got finished. */
  unproven(time: number) {
    const sql = `SELECT * FROM requests WHERE proof IS NULL AND time > ? AND
      (status = 'waiting' OR (status = 'sending' AND kind IN ('open', 'recover', 'reply'))) ORDER BY rowid`;
    return this.db.prepare(sql).all(time) as unknown as Request[];
  }
  /**
   * Whether this email came from an address without an account instead: the owner has
   * several Gmails and picked the wrong one.
   */
  stray(subject: string, owner: string, time: number): boolean {
    const sql = `SELECT 1 FROM requests WHERE subject = ? AND sender != ? AND time > ? AND status = 'failed'
      AND sender NOT IN (SELECT address FROM passkeys WHERE address IS NOT NULL)`;
    return !!this.db.prepare(sql).get(subject, owner, time);
  }
  /** Whether this conversation is about a deal, also one that is not approved yet. */
  aboutDeal(references: string[]): boolean {
    const known = this.db.prepare("SELECT 1 FROM requests WHERE message_id = ? AND kind = 'hold'");
    return references.some((id) => known.get(id));
  }
  dealIn(references: string[]) {
    const find = this.db.prepare("SELECT * FROM deals WHERE thread = ?");
    return references.map((id) => find.get(id)).find((d) => d) as unknown as Deal | undefined;
  }
  /** Replies that wait until their sender has an account. */
  paused(sender: string) {
    return this.db.prepare("SELECT * FROM requests WHERE sender = ? AND status = 'paused'").all(sender) as unknown as Request[];
  }
  addDeal(d: Deal) {
    const names = Object.keys(d);
    this.db.prepare(`INSERT OR IGNORE INTO deals (${names}) VALUES (${names.map((n) => ":" + n)})`).run(d as any);
  }
  deal(id: string) {
    return this.db.prepare("SELECT * FROM deals WHERE id = ?").get(id) as unknown as Deal | undefined;
  }
  /** The worker's newest reply that says it is done. */
  replyTo(deal: string) {
    return this.db.prepare("SELECT * FROM requests WHERE deal = ? ORDER BY rowid DESC LIMIT 1").get(deal) as unknown as Request | undefined;
  }
  /** Moves a deal on, or its deadline. False if it was there already, so that people hear of it once. */
  moveDeal(id: string, stage: number, until: number, tx: string | null): boolean {
    const sql = "UPDATE deals SET stage = ?, until = ?, history = json_insert(history, '$[#]', json_array(?, ?, ?)) WHERE id = ? AND (stage != ? OR until != ?)";
    return this.db.prepare(sql).run(stage, until, stage, Date.now(), tx, id, stage, until).changes === 1;
  }
  /** Remembers the deadline that the payer picked while writing the email. */
  plan(sender: string, subject: string, until: number) {
    this.db.prepare("INSERT OR REPLACE INTO plans (sender, subject, until) VALUES (?, ?, ?)").run(sender, subject, until);
  }
  /** Nothing once it has passed. */
  planned(sender: string, subject: string) {
    return (this.db.prepare("SELECT until FROM plans WHERE sender = ? AND subject = ? AND until > unixepoch()").get(sender, subject) as { until: number } | undefined)?.until ?? null;
  }
  /** True the first time. */
  hint(id: string): boolean {
    return this.db.prepare("UPDATE deals SET hinted = 1 WHERE id = ? AND hinted = 0").run(id).changes === 1;
  }
  dealsOf(address: string) {
    return this.db.prepare("SELECT * FROM deals WHERE sender = :a OR recipient = :a ORDER BY rowid DESC LIMIT 30").all({ a: address }) as unknown as Deal[];
  }
  /** Deals whose time is up. */
  dueDeals(time: number) {
    return this.db.prepare("SELECT * FROM deals WHERE stage IN (0, 1) AND until < ?").all(time) as unknown as Deal[];
  }
  /** The email that opened this account. */
  opening(address: string) {
    const sql = "SELECT * FROM requests WHERE sender = ? AND kind = 'open' AND status = 'done' ORDER BY time DESC LIMIT 1";
    return this.db.prepare(sql).get(address) as unknown as Request | undefined;
  }
  countSince(sender: string, time: number): number {
    return (this.db.prepare("SELECT count(*) n FROM requests WHERE sender = ? AND time > ?").get(sender, time) as any).n;
  }

  addPasskey(code: string, passkey: Uint8Array, credential: string, zone: string | null = null) {
    this.db.prepare("INSERT OR IGNORE INTO passkeys (code, passkey, credential, zone) VALUES (?, ?, ?, ?)").run(code, passkey, credential, zone);
  }
  /** Where the owner of a passkey was last seen, so that emails tell their time. */
  moveTo(code: string, zone: string) {
    this.db.prepare("UPDATE passkeys SET zone = ? WHERE code = ?").run(zone, code);
  }
  zoneOf(address: string) {
    const sql = "SELECT zone FROM passkeys WHERE address = ? AND zone IS NOT NULL ORDER BY rowid DESC LIMIT 1";
    return (this.db.prepare(sql).get(address) as { zone: string } | undefined)?.zone;
  }
  /** The first to use a credential owns it: others can see its name and register it too. */
  passkeyOf(credential: string) {
    const sql = "SELECT code, address FROM passkeys WHERE credential = ? AND address IS NOT NULL ORDER BY rowid LIMIT 1";
    return this.db.prepare(sql).get(credential) as unknown as { code: string; address: string } | undefined;
  }
  passkey(code: string) {
    return this.db.prepare("SELECT * FROM passkeys WHERE code = ?").get(code) as unknown as
      | { code: string; passkey: Uint8Array; credential: string; address: string | null; funded: number }
      | undefined;
  }
  /** Whether the email that names this passkey has done its work. */
  handled(kind: "open" | "recover", code: string): boolean {
    const sql = "SELECT 1 FROM requests WHERE kind = ? AND status = 'done' AND lower(subject) = ?";
    return !!this.db.prepare(sql).get(kind, `${kind} account ${code}`);
  }
  /** How the newest email that names this passkey is doing. */
  emailFor(code: string) {
    const sql = "SELECT status, error FROM requests WHERE lower(subject) IN (?, ?) ORDER BY rowid DESC LIMIT 1";
    return this.db.prepare(sql).get(`open account ${code}`, `recover account ${code}`) as Pick<Request, "status" | "error"> | undefined;
  }
  /** Makes this the only passkey of an address, after a recovery. */
  replacePasskeys(code: string, address: string) {
    this.db.prepare("UPDATE passkeys SET address = NULL WHERE address = ?").run(address);
    this.link(code, address);
  }

  addRecovery(address: string, code: string, readyAt: number) {
    this.db.prepare("INSERT OR REPLACE INTO recoveries (address, code, ready_at) VALUES (?, ?, ?)").run(address, code, readyAt);
  }
  recoveryBy(code: string) {
    return this.db.prepare("SELECT ready_at FROM recoveries WHERE code = ?").get(code) as { ready_at: number } | undefined;
  }
  dueRecoveries(time: number) {
    const sql = "SELECT address, code FROM recoveries WHERE ready_at < ?";
    return this.db.prepare(sql).all(time) as unknown as { address: string; code: string }[];
  }
  endRecovery(address: string) {
    this.db.prepare("DELETE FROM recoveries WHERE address = ?").run(address);
  }
  /** The passkeys an address has used. The browser offers whichever this device has. */
  credentialsOf(address: string): string[] {
    return this.db.prepare("SELECT credential FROM passkeys WHERE address = ?").all(address).map((p) => p.credential as string);
  }
  link(code: string, address: string) {
    this.db.prepare("UPDATE passkeys SET address = ? WHERE code = ?").run(address, code);
  }
  /** True the first time, for any passkey of this address. */
  fund(address: string): boolean {
    const had = this.db.prepare("SELECT 1 FROM passkeys WHERE address = ? AND funded = 1").get(address);
    return !had && this.db.prepare("UPDATE passkeys SET funded = 1 WHERE address = ?").run(address).changes > 0;
  }
  unfund(address: string) {
    this.db.prepare("UPDATE passkeys SET funded = 0 WHERE address = ?").run(address);
  }

  addGift(g: Gift) {
    const sql = "INSERT OR REPLACE INTO gifts (number, sender, recipient, units, status) VALUES (?, ?, ?, ?, ?)";
    this.db.prepare(sql).run(g.number, g.sender, g.recipient, g.units, g.status);
  }
  gift(number: string) {
    return this.db.prepare("SELECT * FROM gifts WHERE number = ?").get(number) as unknown as Gift | undefined;
  }
  giftsFor(recipient: string) {
    const sql = "SELECT * FROM gifts WHERE recipient = ? AND status = 'waiting'";
    return this.db.prepare(sql).all(recipient) as unknown as Gift[];
  }
  /** Waiting gifts whose recipient has opened an account since. */
  giftsToCollect() {
    const sql = "SELECT * FROM gifts WHERE status = 'waiting' AND recipient IN (SELECT address FROM passkeys)";
    return this.db.prepare(sql).all() as unknown as Gift[];
  }
  giftsFrom(sender: string) {
    const sql = "SELECT * FROM gifts WHERE sender = ? AND status = 'waiting'";
    return this.db.prepare(sql).all(sender) as unknown as Gift[];
  }
  closeGift(number: string, status: "collected" | "returned") {
    this.db.prepare("UPDATE gifts SET status = ? WHERE number = ?").run(status, number);
  }
}
