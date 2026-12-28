/** Counts visits with Vercel Web Analytics, which sets no cookies. Loads only on the live website. */
interface Visit { type: string; url: string }

/** A payment's link lets anyone read it, so visits are counted without the payment's id. */
export function nameless(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + pathname.replace(/[0-9a-f]{32}/gi, "[id]");
}

export function count() {
  if (location.protocol !== "https:") return;
  const w = window as unknown as { vaq?: unknown[]; va?: (...what: unknown[]) => void };
  w.va = (...what) => { (w.vaq ??= []).push(what); };
  w.va("beforeSend", (visit: Visit) => ({ ...visit, url: nameless(visit.url) }));
  const script = document.createElement("script");
  script.src = "/_vercel/insights/script.js";
  script.defer = true;
  document.head.append(script);
}
