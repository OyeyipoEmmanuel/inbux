/** The website: its files and its API. Everything under /practice is the practice mode. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { accountCommand, type Approval } from "./contract.ts";
import { readJson } from "./files.ts";
import type { Practice } from "./practice.ts";
import { Problem, type Cheat, type DealCheat, type Service, type Step } from "./service.ts";
import { Limiter, Sessions, visitor } from "./session.ts";
import type { Store } from "./store.ts";
import { website } from "./website.ts";

export interface World {
  service: Service;
  store: Store;
  /** The address people write to. */
  address: string;
  /** Whether emails can arrive. */
  open: boolean;
  /** Seconds before a new passkey takes over. */
  delay: number;
  practice?: Practice;
}

class SignedOut extends Problem {}

type Body = Record<string, unknown>;

async function body(req: IncomingMessage): Promise<Body> {
  // Other websites cannot send this type without asking first.
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new Problem("Send JSON.");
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
function asked(text: string): [string, number] {
  try {
    const [subject, seconds] = JSON.parse(Buffer.from(text, "base64url").toString());
    if (typeof subject === "string" && seconds >= 0) return [subject, seconds];
  } catch {}
  throw new Problem("That is not an email.");
}
/** The visitor's time zone, if their browser named a real one. */
function zone(b: Body): string | null {
  if (typeof b.zone !== "string" || !/^[A-Za-z][\w+/-]{1,63}$/.test(b.zone)) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: b.zone }) && b.zone;
  } catch {
    return null;
  }
}
const signed = (b: Body) => ({
  authenticatorData: bytes(b.authenticatorData, 37, 1024),
  clientData: bytes(b.clientData, 1, 1024),
  signature: bytes(b.signature, 64),
});
function approval(b: Body): Approval {
  const { authenticatorData, clientData, signature } = signed(b);
  if (!Number.isSafeInteger(b.expires) || (b.expires as number) < 0) throw new Problem("expires must be a time.");
  return { authenticator_data: authenticatorData, client_data: clientData, signature, expires: BigInt(b.expires as number) };
}

/** Real transactions that the home page links to. */
const { steps } = readJson<{ steps: { ok: boolean; step: string; transaction: string }[] }>("deployments/first-payment.json");
const examples = {
  paid: steps.find((s) => s.ok && s.step.includes("pays"))?.transaction,
  refused: steps.find((s) => !s.ok)?.transaction,
};

const BOX = /^[0-9a-f]{16}$/;
const CHEATS = ["amount", "recipient", "again"];

function api(world: World, origin: string, cookie: string) {
  const { service, store, practice } = world;
  const sessions = new Sessions(origin);
  const limits = { visitor: new Limiter(120), cheats: new Limiter(10), allCheats: new Limiter(300), dollars: new Limiter(3), mail: new Limiter(300), visitorMail: new Limiter(40) };
  const allow = (limiter: Limiter, key: string) => {
    if (!limiter.allow(key)) throw new Problem("That is a lot of tries. Please wait an hour.");
  };
  const joining = new Map<string, Promise<unknown>>();
  /** Opens the practice friend's account, once. */
  const join = (practice: Practice, box: string) => {
    const { friend } = practice.addresses(box);
    if (store.credentialsOf(friend).length > 0) return Promise.resolve();
    const running = joining.get(box);
    if (running) return running;
    const { passkey } = practice.phone(box);
    const subject = accountCommand("open", passkey);
    store.addPasskey(subject.slice(-32), passkey, `friend${box}`);
    const work = service.receive(practice.writeAs("friend", box, subject)).finally(() => joining.delete(box));
    joining.set(box, work);
    return work;
  };
  const setCookie = (res: ServerResponse, token: string, seconds: number) =>
    res.setHeader("set-cookie", `${cookie}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${origin.startsWith("https:") ? "; Secure" : ""}`);

  return async (req: IncomingMessage, res: ServerResponse, path: string[]): Promise<object | undefined> => {
    const [what, id, verb] = path as [string?, string?, string?];
    const token = req.headers.cookie?.match(new RegExp(`(?:^|; )${cookie}=([\\w-]+)`))?.[1];
    const reader = () => {
      // Asked every time, because a recovered account belongs to another passkey.
      const code = sessions.who(token);
      return (code && store.passkey(code)?.address) || undefined;
    };
    const me = () => {
      const address = reader();
      if (!address) throw new SignedOut("Please sign in.");
      return address;
    };
    const from = visitor(req.socket.remoteAddress, String(req.headers["x-forwarded-for"] ?? ""));
    if (req.method === "POST") allow(limits.visitor, from);

    switch (`${req.method} ${what}${id ? "/:id" : ""}${verb ? "/" + verb : ""}`) {
      case "GET config":
        return { address: world.address, open: world.open, delay: world.delay, deadline: service.deadline, examples };

      case "POST passkeys": {
        const b = await body(req);
        const passkey = bytes(b.passkey, 65);
        const open = accountCommand("open", passkey);
        store.addPasskey(open.slice(-32), passkey, bytes(b.credential, 1, 1023).toString("base64url"), zone(b));
        return { open, recover: accountCommand("recover", passkey) };
      }
      case "GET passkeys/:id": {
        const email = store.emailFor(id!) ?? null;
        if (!email && store.passkey(id!)) service.expect();
        return {
          open: store.handled("open", id!), recovering: store.handled("recover", id!), email, readyAt: store.recoveryBy(id!)?.ready_at ?? null, active: !!store.passkey(id!)?.address,
        };
      }

      case "POST challenge":
        return { challenge: sessions.challenge() };
      case "POST session": {
        const b = await body(req);
        const known = store.passkeyOf(bytes(b.credential, 1, 1023).toString("base64url"));
        const passkey = known && store.passkey(known.code)!.passkey;
        if (!known || !passkey) throw new Problem("That passkey does not control an account yet.");
        if (!sessions.check(passkey, signed(b))) throw new Problem("That did not work. Please try again.");
        if (!(await service.controls(known.address, passkey))) throw new Problem("That passkey does not control an account.");
        const here = zone(b);
        if (here) store.moveTo(known.code, here);
        setCookie(res, sessions.start(known.code), 24 * 60 * 60);
        return { address: known.address };
      }
      case "POST session/:id":
        if (id !== "end") return;
        if (token) sessions.end(token);
        setCookie(res, "", 0);
        return {};

      case "GET account":
        return service.account(me());
      case "GET activity":
        return service.activity(me());
      case "GET activity/:id": {
        // The subject of the email the owner just wrote, and how long ago.
        const [subject, seconds] = asked(id!);
        return service.awaited(me(), subject, seconds);
      }
      case "POST account/:id":
        if (id !== "add") return;
        allow(limits.dollars, me());
        return service.addTestDollars(me());
      case "GET recovery":
        return service.cancelView(me());
      case "POST recovery":
        return service.cancelRecovery(me(), approval(await body(req)));
      case "GET gifts/:id":
        return service.takeBackView(me(), id!);
      case "POST gifts/:id":
        return service.takeBack(me(), id!, approval(await body(req)));

      case "GET requests/:id":
        return service.view(id!, reader());
      case "POST requests/:id/approve":
        return body(req).then((b) => service.approve(id!, approval(b), b.time));
      case "POST plans": {
        const { subject, until } = await body(req);
        return service.plan(me(), subject, until);
      }
      case "GET deals/:id":
        return service.dealView(id!, reader());
      case "GET deals/:id/release":
      case "GET deals/:id/object":
      case "GET deals/:id/refund":
      case "GET deals/:id/more_time":
        return service.stepView(id!, verb as Step);
      case "POST deals/:id/release":
      case "POST deals/:id/object":
      case "POST deals/:id/refund":
      case "POST deals/:id/more_time":
        return body(req).then((b) => service.step(id!, verb as Step, approval(b), b.until));
      case "POST requests/:id/cheat": {
        const { how } = await body(req);
        if (!CHEATS.includes(how as string)) throw new Problem("Unknown kind of cheating.");
        allow(limits.cheats, id!);
        allow(limits.allCheats, "");
        return service.cheat(id!, how as Cheat);
      }

      case "GET box/:id":
        if (!practice || !BOX.test(id!)) return;
        return { ...practice.addresses(id!), letters: practice.read(id!) };
      case "POST box/:id": {
        if (!practice || !BOX.test(id!)) return;
        const { subject } = await body(req);
        if (typeof subject !== "string" || subject.length > 200 || !/^[\x20-\x7e]*$/.test(subject)) {
          throw new Problem("Use a short subject with plain letters.");
        }
        if (service.busy) throw new Problem("Many people are trying Inbux right now. Please send it again in a minute.");
        allow(limits.visitorMail, from);
        allow(limits.mail, "");
        const outcome = await service.receive(practice.write(id!, subject));
        // Joanne gets ready while the visitor picks a deadline, so her reply can count at once.
        if (outcome === "hold: waiting") join(practice, id!).catch(console.error);
        return { outcome };
      }
      case "POST box/:id/reply": {
        if (!practice || !BOX.test(id!)) return;
        const { deal, how } = await body(req);
        const d = typeof deal === "string" ? store.deal(deal) : undefined;
        if (d?.sender !== practice.addresses(id!).you || d.recipient !== practice.addresses(id!).friend) throw new Problem("Start a deal with Joanne first.");
        if (service.busy) throw new Problem("Many people are trying Inbux right now. Please send it again in a minute.");
        allow(limits.visitorMail, from);
        allow(limits.mail, "");
        const subject = `Re: ${d.subject}`;
        if (how === "stranger" || how === "elsewhere") {
          allow(limits.allCheats, "");
          const references = [how === "stranger" ? d.thread : `<another-${id}@mail.gmail.com>`];
          return service.cheatDeal(d.id, practice.writeAs(how === "stranger" ? "stranger" : "friend", id!, subject, { text: "Done", references }), how as DealCheat);
        }
        await join(practice, id!);
        const you = practice.addresses(id!).you;
        await practice.deliver({ to: you, subject, text: "", parts: { title: "Joanne replied", lines: ["Done! Here it is."] } });
        return { outcome: await service.receive(practice.writeAs("friend", id!, subject, { text: "Done! Here it is.", references: [d.thread] })) };
      }
    }
  };
}

const safe = (scripts: string) => ({
  "content-security-policy": `default-src 'self'; script-src 'self' ${scripts}; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
});

export function site(real: World | undefined, practice: World, origin: string) {
  const { files, inline } = website();
  const headers = safe(inline);
  const realApi = real && api(real, origin, "inbux");
  const practiceApi = api(practice, origin, "practice");

  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, type: string, content: string | Buffer, cache = "no-store") => {
      res.writeHead(status, { ...headers, "content-type": type, "cache-control": cache });
      res.end(content);
    };
    // Not a URL yet: "//" is a request anyone can send, and not one that URL can read.
    const path = (req.url ?? "/").split(/[?#]/, 1)[0]!;
    if (!path.startsWith("/api/")) {
      const file = files.get(path) ?? (/\.\w+$/.test(path) ? undefined : files.get("/index.html"));
      if (!file || !["GET", "HEAD"].includes(req.method!)) return send(404, "text/plain", "Not found");
      const small = file.gzip && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
      if (small) res.setHeader("content-encoding", "gzip");
      res.setHeader("vary", "accept-encoding");
      // Vercel may keep the website's files near visitors. Answers from the API are never kept.
      res.setHeader("vercel-cdn-cache-control", "max-age=600, stale-while-revalidate=86400");
      return send(200, file.type, small ? file.gzip! : file.content, file.cache);
    }
    let [status, value]: [number, object] = [404, { error: "Not found." }];
    try {
      const parts = path.split("/").slice(2);
      const isPractice = parts[0] === "practice";
      const found = isPractice ? await practiceApi(req, res, parts.slice(1)) : await realApi?.(req, res, parts);
      if (found) [status, value] = [200, found];
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e);
      [status, value] = e instanceof Problem ? [e instanceof SignedOut ? 401 : 400, { error: e.message }] : [500, { error: "Something went wrong on our side." }];
    }
    send(status, "application/json", JSON.stringify(value));
  };
  return createServer((req, res) => {
    // One strange request must never stop the server for everyone.
    answer(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
}
