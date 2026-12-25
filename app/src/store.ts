/** What the server remembers. Losing it loses no money: balances live in the contract. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Status = "waiting" | "sending" | "unconfirmed" | "done" | "failed";
export interface Request {
  id: string;
  kind: "open" | "recover" | "pay" | "withdraw" | "unknown";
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
  /** The network resources of the sent call, reused to show a changed copy failing. */
  resources: string | null;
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
      CREATE TABLE IF NOT EXISTS passkeys (code TEXT PRIMARY KEY, passkey BLOB NOT NULL, address TEXT, funded INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, sender TEXT NOT NULL,
        recipient TEXT, amount TEXT, units TEXT, subject TEXT NOT NULL, message_id TEXT NOT NULL, signed BLOB NOT NULL,
        signature BLOB NOT NULL, modulus BLOB NOT NULL, time INTEGER NOT NULL, proof TEXT, tx TEXT, error TEXT, gift TEXT,
        resources TEXT);
      CREATE INDEX IF NOT EXISTS by_sender ON requests (sender, time);
      CREATE TABLE IF NOT EXISTS gifts (number TEXT PRIMARY KEY, sender TEXT NOT NULL, recipient TEXT NOT NULL, units TEXT NOT NULL, status TEXT NOT NULL);
    `);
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
  /** Moves a request on only if it is still where we think it is. */
  claim(id: string, from: Status, to: Status): boolean {
    return this.db.prepare("UPDATE requests SET status = ? WHERE id = ? AND status = ?").run(to, id, from).changes === 1;
  }
  inStatus(status: Status) {
    return this.db.prepare("SELECT * FROM requests WHERE status = ?").all(status) as unknown as Request[];
  }
  countSince(sender: string, time: number): number {
    return (this.db.prepare("SELECT count(*) n FROM requests WHERE sender = ? AND time > ?").get(sender, time) as any).n;
  }

  addPasskey(code: string, passkey: Uint8Array) {
    this.db.prepare("INSERT OR IGNORE INTO passkeys (code, passkey) VALUES (?, ?)").run(code, passkey);
  }
  passkey(code: string) {
    return this.db.prepare("SELECT * FROM passkeys WHERE code = ?").get(code) as unknown as
      | { code: string; passkey: Uint8Array; address: string | null; funded: number }
      | undefined;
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
  closeGift(number: string, status: "collected" | "returned") {
    this.db.prepare("UPDATE gifts SET status = ? WHERE number = ?").run(status, number);
  }
}
