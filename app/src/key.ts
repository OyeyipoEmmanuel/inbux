/**
 * An approval key held by a program instead of a phone. The contract cannot tell the
 * difference: it checks a P-256 signature over the same bytes a passkey would sign.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { Approval, Inbux } from "./contract.ts";
import { sha256 } from "./files.ts";

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export class SoftwareKey {
  private key: KeyObject;
  readonly passkey: Buffer;
  /** Makes a new key, or loads one that `toString` saved. */
  constructor(saved?: string) {
    this.key = saved ? createPrivateKey(saved) : generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const { x, y } = createPublicKey(this.key).export({ format: "jwk" });
    this.passkey = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
  }

  toString() {
    return this.key.export({ type: "pkcs8", format: "pem" }).toString();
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
