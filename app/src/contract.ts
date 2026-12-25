/** Builds, sends and reads calls to the Inbux contract. */
import {
  Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, contract, rpc, xdr, type Transaction,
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
    const source = await this.server.getAccount(this.keypair.publicKey());
    const builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.passphrase });
    for (const o of operations) builder.addOperation(o);
    return builder.setTimeout(60).build();
  }

  async submit(tx: Transaction): Promise<Result> {
    tx.sign(this.keypair);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== "PENDING") throw new Error(`Stellar did not take the transaction: ${sent.status}`);
    const done = await this.server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 500 });
    if (done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new Error(`No result yet for ${sent.hash}`);
    return {
      hash: sent.hash,
      ok: done.status === rpc.Api.GetTransactionStatus.SUCCESS,
      value: "returnValue" in done ? done.returnValue : undefined,
    };
  }

  /** Works out what a contract call needs, then sends it. Throws if it would fail. */
  async send(operation: xdr.Operation) {
    return this.submit(await this.server.prepareTransaction(await this.build(operation)));
  }
}

export class Inbux {
  readonly sender: Sender;
  readonly deployment: Deployment;
  private spec: contract.Spec;
  constructor(sender: Sender, deployment: Deployment, spec: contract.Spec) {
    this.sender = sender;
    this.deployment = deployment;
    this.spec = spec;
  }

  static async connect(deployment: Deployment, keypair: Keypair) {
    const sender = new Sender(deployment.rpc, deployment.passphrase, keypair);
    const wasm = await sender.server.getContractWasmByContractId(deployment.contract);
    return new Inbux(sender, deployment, await contract.Spec.fromWasm(wasm));
  }

  operation(name: string, args: object) {
    return new Contract(this.deployment.contract).call(name, ...this.spec.funcArgsToScVals(name, args));
  }

  async call(name: string, args: object): Promise<Result> {
    const result = await this.sender.send(this.operation(name, args));
    return { ...result, value: result.value && this.spec.funcResToNative(name, result.value as xdr.ScVal) };
  }

  async read(name: string, args: object): Promise<any> {
    const sim = await this.sender.server.simulateTransaction(await this.sender.build(this.operation(name, args)));
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return this.spec.funcResToNative(name, sim.result!.retval);
  }

  /**
   * Sends a changed copy of a valid call. Stellar's tools refuse to build a call that
   * would fail, so this borrows the resources of the valid one and lets the network
   * itself refuse it, on the record.
   */
  async cheat(name: string, honest: object, changed: object): Promise<Result> {
    const valid = await this.sender.server.simulateTransaction(await this.sender.build(this.operation(name, honest)));
    if (!rpc.Api.isSimulationSuccess(valid)) throw new Error("the unchanged call must be valid");
    const source = await this.sender.server.getAccount(this.sender.keypair.publicKey());
    const tx = new TransactionBuilder(source, {
      fee: String(Number(BASE_FEE) + Number(valid.minResourceFee)),
      networkPassphrase: this.deployment.passphrase,
    })
      .addOperation(this.operation(name, changed))
      .setSorobanData(valid.transactionData.build())
      .setTimeout(60)
      .build();
    return this.sender.submit(tx);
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
