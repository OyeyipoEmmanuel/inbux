/** The website's API. */
import { createServer, type IncomingMessage } from "node:http";
import { accountCommand, type Approval } from "./contract.ts";
import { Problem, type Service } from "./service.ts";
import type { Store } from "./store.ts";

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > 16 * 1024) throw new Problem("That is too much data.");
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString());
    if (value && typeof value === "object") return value;
  } catch {}
  throw new Problem("That is not JSON.");
}

function bytes(value: unknown, shortest: number, longest = shortest): Buffer {
  const b = Buffer.from(typeof value === "string" ? value : "", "base64url");
  if (b.length < shortest || b.length > longest) throw new Problem("A field has the wrong length.");
  return b;
}

function approval(b: Record<string, unknown>): Approval {
  if (!Number.isSafeInteger(b.expires) || (b.expires as number) < 0) throw new Problem("expires must be a time.");
  return {
    authenticator_data: bytes(b.authenticatorData, 37, 1024),
    client_data: bytes(b.clientData, 1, 1024),
    signature: bytes(b.signature, 64),
    expires: BigInt(b.expires as number),
  };
}

export function api(service: Service, store: Store, address: string) {
  const answer = async (req: IncomingMessage): Promise<object | undefined> => {
    const [, root, what, id, verb] = new URL(req.url!, "http://x").pathname.split("/");
    const route = `${req.method} ${root}/${what}${id ? "/:id" : ""}${verb ? "/" + verb : ""}`;
    switch (route) {
      case "POST api/passkeys": {
        const passkey = bytes((await body(req)).passkey, 65);
        const open = accountCommand("open", passkey);
        store.addPasskey(open.slice(-32), passkey);
        return { address, open, recover: accountCommand("recover", passkey) };
      }
      case "GET api/requests/:id":
        return service.view(id!);
      case "POST api/requests/:id/approve":
        return service.approve(id!, approval(await body(req)));
    }
  };
  return createServer(async (req, res) => {
    let [status, value]: [number, object] = [404, { error: "Not found." }];
    try {
      const found = await answer(req);
      if (found) [status, value] = [200, found];
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e);
      [status, value] = e instanceof Problem ? [400, { error: e.message }] : [500, { error: "Something went wrong." }];
    }
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(JSON.stringify(value));
  });
}
