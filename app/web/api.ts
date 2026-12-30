/** Talks to the server. The same pages work for real email and for practice mode. */
export const practice = () => location.pathname.startsWith("/practice");
/** A page's address in the current mode. */
export const link = (path: string) => (practice() ? "/practice" : "") + path || "/";

/** The server said no, and this is its reason. Any other error means we could not reach it. */
export class Refusal extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** So that our emails tell this person's own time. */
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const get = <T = any>(path: string): Promise<T> => ask(path);
export const post = <T = any>(path: string, body: object = {}): Promise<T> =>
  ask(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function ask(path: string, options: RequestInit = {}) {
  // A payment can take a minute to confirm. Longer than this, nobody is answering.
  const r = await fetch(`/api${practice() ? "/practice" : ""}${path}`, { ...options, signal: AbortSignal.timeout(options.method ? 110_000 : 20_000) }).catch(() => undefined);
  const value = await r?.json().catch(() => undefined);
  const reached = !!r && !!value;
  connection(reached);
  if (!reached) throw new Error("We cannot reach Inbux right now. Check your connection and try again.");
  if (!r.ok) throw new Refusal(value.error, r.status);
  return value;
}

let lost = 0;
/** Says so while the server cannot be reached. One missed answer is not worth a message. */
function connection(reached: boolean) {
  lost = reached ? 0 : lost + 1;
  const bar = document.querySelector<HTMLElement>("#connection");
  if (bar) bar.textContent = lost > 1 ? "Connection lost. Trying again…" : "";
}

/** The practice mailbox this browser uses. */
export function box(): string {
  let b = localStorage.getItem("box");
  if (!b) {
    b = [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("box", b);
  }
  return b;
}
