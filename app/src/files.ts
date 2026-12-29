/** Where things are kept. `.secrets` and `keys` never go into git. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const ROOT = join(import.meta.dirname, "../..");
/** The proving keys. A contract works only with the keys it was made with, so new proofs get a new folder. */
export const KEYS = "keys/2";

export const sha256 = (...parts: (Uint8Array | string)[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};
export const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
export const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path), JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
};

/** Reads a secret, making it the first time. */
export function secret(name: string, make: () => string): string {
  const path = join(ROOT, ".secrets", name);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, make(), { mode: 0o600 });
  }
  return readFileSync(path, "utf8").trim();
}

/** What is public about one deployment. */
export interface Deployment {
  network: string;
  rpc: string;
  passphrase: string;
  contract: string;
  token: string;
  /** The website passkeys belong to. */
  site: string;
  /** Seconds before a new passkey takes over. */
  delay: number;
  note: string;
}
