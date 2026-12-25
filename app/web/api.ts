/** Talks to the server. The same pages work for real email and for practice mode. */
export const practice = () => location.pathname.startsWith("/practice");
/** A page's address in the current mode. */
export const link = (path: string) => (practice() ? "/practice" : "") + path || "/";

export async function get<T = any>(path: string): Promise<T> {
  return read(await fetch(`/api${practice() ? "/practice" : ""}${path}`));
}
export async function post<T = any>(path: string, body: object = {}): Promise<T> {
  return read(await fetch(`/api${practice() ? "/practice" : ""}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}
async function read(r: Response) {
  const value = await r.json().catch(() => ({ error: "The server did not answer. Please try again." }));
  if (!r.ok) throw new Error(value.error);
  return value;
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
