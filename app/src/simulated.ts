/**
 * Stand-ins for Gmail and a phone, for trying the contract without either. Both use
 * real cryptography, but with keys made here.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { secret, sha256 } from "./files.ts";
import { SoftwareKey } from "./key.ts";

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
  send(from: string, subject: string, { text = "", references = [] as string[] } = {}) {
    const body = text && `${text}\r\n`;
    const time = Math.floor(Date.now() / 1000);
    const signed = Buffer.from(
      [
        "to:pay@inbux.app",
        `subject:${subject}`,
        `message-id:<${randomUUID()}@mail.gmail.com>`,
        `date:${new Date(time * 1000).toUTCString()}`,
        `from:${from}`,
        ...(references.length ? [`in-reply-to:${references.at(-1)}`, `references:${references.join(" ")}`] : []),
        "mime-version:1.0",
        `dkim-signature:v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=simulated; t=${time}; x=${time + 604800}; darn=inbux.app; h=to:subject:message-id:date:from:in-reply-to:references:mime-version:from:to:cc:subject :date:message-id:reply-to; bh=${sha256(body).toString("base64")}; b=`,
      ].join("\r\n"),
    );
    const signature = sign("sha256", signed, this.key);
    const headers = signed.toString().replace(/(^|\n)([a-z])/g, (_, start, c) => start + c.toUpperCase());
    // The email as it arrives, with the signature folded over lines.
    const folded = signature.toString("base64").match(/.{1,70}/g)!.join("\r\n ");
    const raw = Buffer.from(`${headers}${folded}\r\n\r\n${body}\r\n`);
    return { signed, raw, digest: sha256(signed), signature };
  }
}

export class SimulatedPhone extends SoftwareKey {}
