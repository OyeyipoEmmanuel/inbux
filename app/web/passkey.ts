/** Makes passkeys and asks them to sign. */
const text = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fromText = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const utf8 = (s: string) => new TextEncoder().encode(s);

async function sha256(...parts: Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", all));
}

const NONE = "This browser cannot use passkeys. Open this page in Chrome or Safari instead.";

function explain(e: unknown): Error {
  const name = (e as Error).name;
  if (name === "NotAllowedError") return new Error("The fingerprint prompt was closed or took too long. Please try again.");
  if (name === "InvalidStateError") return new Error("Another prompt is still open. Close it and try again.");
  if (name === "NotSupportedError") return new Error("This device cannot make the kind of passkey we need. Try your phone.");
  if (name === "SecurityError") return new Error("Passkeys do not work on this web address.");
  return e as Error;
}

export async function create(name: string) {
  if (!window.PublicKeyCredential) throw new Error(NONE);
  const made = (await navigator.credentials
    .create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Inbux", id: location.hostname },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
        // The one kind that Stellar can check: ECDSA on P-256.
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        attestation: "none",
      },
    })
    .catch((e) => Promise.reject(explain(e)))) as PublicKeyCredential;
  const key = (made.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!key) throw new Error("This device made a passkey we cannot use. Try your phone.");
  // The last 65 bytes of the standard encoding are the point itself.
  return { passkey: text(key.slice(-65)), credential: text(made.rawId) };
}

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Browsers return DER. Stellar wants r and s, 32 bytes each, and the lower of the two possible s. */
export function compact(der: Uint8Array): Uint8Array {
  const out = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const length = der[at + 1]!;
    let n = der.slice(at + 2, at + 2 + length);
    at += 2 + length;
    if (n.length > 32) n = n.slice(-32);
    out.set(n, end - n.length);
  }
  const s = BigInt("0x" + [...out.slice(32)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  if (s > ORDER / 2n) out.set(fromHex((ORDER - s).toString(16).padStart(64, "0")), 32);
  return out;
}

async function sign(challenge: Uint8Array, credentials: string[]) {
  if (!window.PublicKeyCredential) throw new Error(NONE);
  const got = (await navigator.credentials
    .get({
      publicKey: {
        challenge: challenge as BufferSource, rpId: location.hostname, userVerification: "required",
        allowCredentials: credentials.map((id) => ({ type: "public-key", id: fromText(id) })),
      },
    })
    .catch((e) => Promise.reject(explain(e)))) as PublicKeyCredential;
  const r = got.response as AuthenticatorAssertionResponse;
  return {
    credential: text(got.rawId), authenticatorData: text(r.authenticatorData), clientData: text(r.clientDataJSON),
    signature: text(compact(new Uint8Array(r.signature))),
  };
}

export const signIn = (challenge: string) => sign(fromText(challenge), []);

export interface ToApprove {
  passphrase: string;
  contract: string;
  credentials: string[];
  /** The server's clock, in seconds. */
  now: number;
}
/** Approves one exact action. The contract builds the same challenge: see contracts/inbux/src/passkey.rs. */
export async function approve(o: ToApprove, action: string, subject: Uint8Array) {
  const expires = o.now + 5 * 60;
  const time = new Uint8Array(8);
  new DataView(time.buffer).setBigUint64(0, BigInt(expires));
  const network = await sha256(utf8(o.passphrase));
  const challenge = await sha256(network, utf8(o.contract), utf8(action), new Uint8Array(1), subject, time);
  return { ...(await sign(challenge, o.credentials)), expires };
}
export { fromHex };
