/** Builds, sends and reads calls to the Inbux contract. */
import {
  Address, BASE_FEE, Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, contract, nativeToScVal, rpc, xdr, type Transaction,
} from "@stellar/stellar-sdk";
import { sha256, type Deployment } from "./files.ts";
import type { Proven } from "./prover.ts";

export interface Approval {
  authenticator_data: Buffer;
  client_data: Buffer;
  signature: Buffer;
  expires: bigint;
}
export interface Result {
  hash: string;
  ok: boolean;
  value?: unknown;
  /** What the call used, so that a changed copy of it can be sent. */
  resources?: Resources;
}
export interface Resources {
  fee: string;
  /** SorobanTransactionData as base64 XDR. */
  data: string;
}

/** The contract would refuse this call, or did. */
export class Refused extends Error {
  readonly code: number | undefined;
  constructor(detail: string) {
    super(detail);
    this.code = Number(/Error\(Contract, #(\d+)\)/.exec(detail)?.[1]) || undefined;
    // A signature by another passkey stops the contract before it can name the error.
    if (!this.code && detail.includes("Error(Crypto, InvalidInput)")) this.code = 9;
  }
}
/** The transaction was sent, but its result is not known yet. */
export class Unconfirmed extends Error {
  readonly hash: string;
  constructor(hash: string) {
    super(`No result yet for ${hash}`);
    this.hash = hash;
  }
}

const hex = (s: string) => Buffer.from(s, "hex");

/** A proven email in the form the contract takes. */
export function emailArgument(proven: Proven, signature: Buffer, modulus: Buffer) {
  const [high, low, blocks, from] = proven.public as [string, string, string, string];
  const { a, b, c } = proven.proof;
  return {
    key: sha256(modulus),
    signature,
    state: Buffer.concat([hex(high).subarray(16), hex(low).subarray(16)]),
    blocks: Number(BigInt("0x" + blocks)),
    tail: hex(proven.tail),
    from: hex(from),
    proof: { a: hex(a), b: hex(b), c: hex(c) },
  };
}

/** Asks again when the network does not answer. Only for questions, which change nothing. */
export async function patiently<T>(ask: () => Promise<T>, tries = 3, wait = 700): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await ask();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, wait * i));
    }
  }
}

/** Sends transactions from one funded account. */
export class Sender {
  readonly server: rpc.Server;
  readonly keypair: Keypair;
  readonly passphrase: string;
  constructor(rpcUrl: string, passphrase: string, keypair: Keypair) {
    this.server = new rpc.Server(rpcUrl);
    this.passphrase = passphrase;
    this.keypair = keypair;
  }

  async build(...operations: xdr.Operation[]): Promise<Transaction> {
    const source = await patiently(() => this.server.getAccount(this.keypair.publicKey()));
    const builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.passphrase });
    for (const o of operations) builder.addOperation(o);
    return builder.setTimeout(60).build();
  }

  /** `onSend` learns the hash just before sending, so the result can be found even after a crash. */
  async submit(tx: Transaction, onSend?: (hash: string) => void): Promise<Result> {
    // Without a record of the hash nobody can look later, so wait until the time limit is over.
    const attempts = onSend ? 60 : 130;
    tx.sign(this.keypair);
    const hash = Buffer.from(tx.hash()).toString("hex");
    onSend?.(hash);
    const sent = await this.server.sendTransaction(tx).catch(() => undefined);
    if (sent && sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
      throw new Error(`Stellar did not take the transaction: ${sent.status}`);
    }
    return (await this.result(hash, attempts)) ?? Promise.reject(new Unconfirmed(hash));
  }

  /** Waits up to 30 seconds for a transaction's result. */
  async result(hash: string, attempts = 60): Promise<Result | undefined> {
    const done = await this.server.pollTransaction(hash, { attempts, sleepStrategy: () => 500 }).catch(() => undefined);
    if (!done || done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return;
    return {
      hash,
      ok: done.status === rpc.Api.GetTransactionStatus.SUCCESS,
      value: "returnValue" in done ? done.returnValue : undefined,
    };
  }

  /** Whether a transaction sent at `time` (in seconds) can no longer happen. False when we cannot tell. */
  async lost(hash: string, time: number): Promise<boolean> {
    const found = await this.server.getTransaction(hash).catch(() => undefined);
    // Its own time limit is one minute, so two are plenty.
    return found?.status === rpc.Api.GetTransactionStatus.NOT_FOUND && Number(found.latestLedgerCloseTime) > time + 120;
  }

  private last: Promise<unknown> = Promise.resolve();
  /** One at a time, because each transaction takes the account's next number. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work, work);
    this.last = next.catch(() => undefined);
    return next;
  }

  /** Works out what a contract call needs, then sends it. Throws if it would fail. */
  send(operation: xdr.Operation, onSend?: (hash: string) => void): Promise<Result> {
    return this.inTurn(async () => {
      const tx = await this.build(operation);
      const valid = await patiently(() => this.server.simulateTransaction(tx));
      if (!rpc.Api.isSimulationSuccess(valid)) throw new Refused("error" in valid ? valid.error : "needs restoring");
      const resources = {
        fee: String(Number(BASE_FEE) + Number(valid.minResourceFee)),
        data: valid.transactionData.build().toXDR("base64"),
      };
      return { ...(await this.submit(rpc.assembleTransaction(tx, valid).build(), onSend)), resources };
    });
  }
}

export class Inbux {
  readonly sender: Sender;
  readonly deployment: Deployment;
  private spec: contract.Spec;
  /** Hash of the contract's code. */
  private code: Buffer;
  constructor(sender: Sender, deployment: Deployment, spec: contract.Spec, code: Buffer) {
    this.code = code;
    this.sender = sender;
    this.deployment = deployment;
    this.spec = spec;
  }

  /** Contracts that share a paying account must share its `sender` too. */
  static async connect(deployment: Deployment, keypair: Keypair, sender = new Sender(deployment.rpc, deployment.passphrase, keypair)) {
    const wasm = await sender.server.getContractWasmByContractId(deployment.contract);
    return new Inbux(sender, deployment, await contract.Spec.fromWasm(wasm), sha256(wasm));
  }

  operation(name: string, args: object) {
    return new Contract(this.deployment.contract).call(name, ...this.spec.funcArgsToScVals(name, args));
  }

  async call(name: string, args: object, onSend?: (hash: string) => void): Promise<Result> {
    const result = await this.sender.send(this.operation(name, args), onSend);
    if (!result.ok) throw new Refused(`${name} failed in ${result.hash}`);
    return { ...result, value: this.value(name, result) };
  }

  /** What a contract function returned. */
  value(name: string, result: Result): any {
    const value = result.value && this.spec.funcResToNative(name, result.value as xdr.ScVal);
    return value && typeof value === "object" && "unwrap" in value ? (value as any).unwrap() : value;
  }

  async read(name: string, args: object): Promise<any> {
    const tx = await this.sender.build(this.operation(name, args));
    const sim = await patiently(() => this.sender.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return this.spec.funcResToNative(name, sim.result!.retval);
  }

  /** What a valid call would use, without sending it. */
  async resources(name: string, args: object): Promise<Resources> {
    const valid = await this.sender.server.simulateTransaction(await this.sender.build(this.operation(name, args)));
    if (!rpc.Api.isSimulationSuccess(valid)) throw new Refused("error" in valid ? valid.error : "needs restoring");
    return {
      fee: String(Number(BASE_FEE) + Number(valid.minResourceFee)),
      data: valid.transactionData.build().toXDR("base64"),
    };
  }

  /**
   * Sends a changed copy of a valid call. Stellar's tools refuse to build a call that
   * would fail, so this borrows the resources of the valid one and lets the network
   * itself refuse it, on the record.
   */
  cheat(name: string, changed: object, { fee, data }: Resources): Promise<Result> {
    return this.sender.inTurn(async () => {
      const source = await this.sender.server.getAccount(this.sender.keypair.publicKey());
      const tx = new TransactionBuilder(source, { fee, networkPassphrase: this.deployment.passphrase })
        .addOperation(this.operation(name, changed))
        .setSorobanData(data)
        .setTimeout(60)
        .build();
      return this.sender.submit(tx);
    });
  }

  /** What a call needs that only reads these entries, for one that Stellar's tools refuse to plan. */
  reads(entries: [string, bigint | Buffer][]): Resources {
    const contract = new Address(this.deployment.contract).toScAddress();
    const key = ([name, id]: [string, bigint | Buffer]) =>
      xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
        contract, durability: xdr.ContractDataDurability.persistent,
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), typeof id === "bigint" ? nativeToScVal(id, { type: "u64" }) : xdr.ScVal.scvBytes(id)]),
      }));
    const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: this.code as any }));
    const data = new SorobanDataBuilder()
      .setReadOnly([new Contract(this.deployment.contract).getFootprint(), code, ...entries.map(key)])
      .setResources(60_000_000, 0, 0)
      .setResourceFee(2_000_000)
      .build();
    return { fee: String(Number(BASE_FEE) + 2_000_000), data: data.toXDR("base64") };
  }

  /** What a passkey must sign to approve `action` on `subject`. See contracts/inbux/src/passkey.rs. */
  challenge(action: string, subject: Uint8Array, expires: bigint) {
    const time = Buffer.alloc(8);
    time.writeBigUInt64BE(expires);
    return sha256(sha256(this.deployment.passphrase), this.deployment.contract, action, "\0", subject, time);
  }
}

/** The text of an "open account" or "recover account" email: it names the new passkey. */
export const accountCommand = (command: "open" | "recover", passkey: Uint8Array) =>
  `${command} account ${sha256(passkey).subarray(0, 16).toString("hex")}`;

export { Address, Operation };
