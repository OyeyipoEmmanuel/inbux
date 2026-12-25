/**
 * Stand-ins for Gmail and a phone, for trying the contract without either. Both use
 * real cryptography, but with keys made here.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import type { Approval, Inbux } from "../src/contract.ts";
import { secret, sha256 } from "../src/files.ts";

export class SimulatedGmail {
  private key: KeyObject;
  readonly modulus: Buffer;
  constructor() {
    this.key = createPrivateKey(
      secret("simulated-gmail.pem", () =>
        generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      ),
    );
    this.modulus = Buffer.from(createPublicKey(this.key).export({ format: "jwk" }).n!, "base64url");
  }

  /** Stands in for the DNS record that holds Gmail's key. */
  lookup = async () => createPublicKey(this.key);

  /** The signed part of an email, laid out the way Gmail does, and its signature. */
  send(from: string, subject: string) {
    const time = Math.floor(Date.now() / 1000);
    const signed = Buffer.from(
      [
        "to:pay@inbux.app",
        `subject:${subject}`,
        `message-id:<${randomUUID()}@mail.gmail.com>`,
        `date:${new Date(time * 1000).toUTCString()}`,
        `from:${from}`,
        "mime-version:1.0",
        `dkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=simulated; t=${time}; x=${time + 604800}; darn=inbux.app; h=to:subject:message-id:date:from:mime-version:from:to:cc:subject :date:message-id:reply-to; bh=${sha256("").toString("base64")}; b=`,
      ].join("\r\n"),
    );
    const signature = sign("sha256", signed, this.key);
    const headers = signed.toString().replace(/(^|\n)([a-z])/g, (_, start, c) => start + c.toUpperCase());
    // The email as it arrives, with the signature folded over lines.
    const folded = signature.toString("base64").match(/.{1,70}/g)!.join("\r\n ");
    const raw = Buffer.from(`${headers}${folded}\r\n\r\n\r\n`);
    return { signed, raw, digest: sha256(signed), signature };
  }
}

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export class SimulatedPhone {
  private key: KeyObject;
  readonly passkey: Buffer;
  constructor() {
    this.key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const { x, y } = createPublicKey(this.key).export({ format: "jwk" });
    this.passkey = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
  }

  approve(inbux: Inbux, action: string, subject: Uint8Array): Approval {
    const { site } = inbux.deployment;
    const expires = BigInt(Math.floor(Date.now() / 1000) + 300);
    const challenge = inbux.challenge(action, subject, expires).toString("base64url");
    const client_data = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge, origin: `https://${site}`, crossOrigin: false }),
    );
    const authenticator_data = Buffer.concat([sha256(site), Buffer.from([0x05, 0, 0, 0, 0])]);
    const data = Buffer.concat([authenticator_data, sha256(client_data)]);
    const signature = sign("sha256", data, { key: this.key, dsaEncoding: "ieee-p1363" });
    // Stellar takes only the lower of the two equivalent signatures.
    const s = BigInt("0x" + signature.subarray(32).toString("hex"));
    if (s > ORDER / 2n) signature.write((ORDER - s).toString(16).padStart(64, "0"), 32, "hex");
    return { authenticator_data, client_data, signature, expires };
  }
}
