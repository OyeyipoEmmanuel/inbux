/** Talks to the Rust prover, which answers one JSON line per request, in order. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { KEYS, ROOT } from "./files.ts";

export interface Proven {
  public: string[];
  tail: string;
  proof: { a: string; b: string; c: string };
}
export interface Identity {
  address: string;
  /** The owner's recovery code. */
  code: string;
  id: string;
}

function binary(): string {
  const exe = process.platform === "win32" ? "inbux-prover.exe" : "inbux-prover";
  const places = [process.env.INBUX_PROVER, join(ROOT, "target/release", exe), join(ROOT, KEYS, exe)];
  const found = places.find((p) => p && existsSync(p));
  if (!found) throw new Error("Build the prover first: cargo build --release -p inbux-prover");
  return found;
}

/** A proof takes about 20 seconds on a small server. */
const STUCK = 120_000;

export class Prover {
  private process: ChildProcess;
  private waiting: { resolve: (v: any) => void; reject: (e: Error) => void }[] = [];
  readonly ready: Promise<unknown>;
  readonly stopped: Promise<void>;

  constructor() {
    this.process = spawn(binary(), ["serve", join(ROOT, KEYS)], { stdio: ["pipe", "pipe", "inherit"] });
    this.ready = this.next();
    createInterface({ input: this.process.stdout! }).on("line", (line) => {
      const request = this.waiting.shift();
      this.watchFirst();
      const answer = JSON.parse(line);
      if (answer.error) request?.reject(new Error(answer.error));
      else request?.resolve(answer);
    });
    const fail = () => this.waiting.splice(0).forEach((w) => w.reject(new Error("the prover stopped")));
    this.process.on("exit", fail).on("error", fail);
    this.process.stdin!.on("error", fail);
    this.stopped = new Promise((resolve) => this.process.on("exit", () => resolve()));
  }

  private timer: NodeJS.Timeout | undefined;
  /** Stops a prover that hangs, because everybody waits behind it. */
  private watchFirst() {
    clearTimeout(this.timer);
    if (this.waiting.length > 0) this.timer = setTimeout(() => this.process.kill(), STUCK);
  }
  /** How many are waiting for an answer. */
  get queue() {
    return this.waiting.length;
  }
  private next<T>(): Promise<T> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      if (this.waiting.length === 1) this.watchFirst();
    });
  }
  private ask<T>(request: object): Promise<T> {
    const answer = this.next<T>();
    this.process.stdin!.write(JSON.stringify(request) + "\n");
    return answer;
  }

  private known = new Map<string, Identity>();
  /** Remembered, because a new question waits until the proof before it is made. */
  async identify(address: string, pepper: string) {
    const key = `${pepper} ${address}`;
    const before = this.known.get(key);
    if (before) return before;
    const identity = await this.ask<Identity>({ do: "identify", address, pepper });
    if (this.known.size >= 5000) this.known.clear();
    this.known.set(key, identity);
    return identity;
  }
  /** The account id, from the owner's recovery code. */
  account(address: string, code: string) {
    return this.ask<{ address: string; id: string }>({ do: "account", address, code });
  }
  async commit(pepper: string) {
    return (await this.ask<{ commitment: string }>({ do: "commit", pepper })).commitment;
  }
  /** `secret` is the server's pepper for "pay" and the owner's recovery code for "own". */
  prove(kind: "pay" | "own", signed: Uint8Array, secret: string) {
    return this.ask<Proven>({ do: "prove", kind, signed: Buffer.from(signed).toString("hex"), secret });
  }
  close() {
    this.process.kill();
  }
}
