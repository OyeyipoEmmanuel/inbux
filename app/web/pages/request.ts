/** One payment, from the email to Stellar: approve it, watch it happen, then try to cheat. */
import { get, link, post, practice, Refusal } from "../api.ts";
import { go, type Page } from "../app.ts";
import { deadline, held } from "../deals.ts";
import { mark, type State } from "../journey.ts";
import { approve, fromHex, type ToApprove } from "../passkey.ts";
import { tell } from "../share.ts";
import { action, explorer, h, icons, receipt, repeat } from "../ui.ts";

interface Request extends ToApprove {
  id: string;
  kind: "pay" | "withdraw" | "hold";
  terms: string;
  status: "waiting" | "sending" | "unconfirmed" | "done" | "failed";
  /** The reader is signed in as the payer. */
  mine: boolean;
  from: string;
  to: string;
  amount: string;
  digest: string;
  until: number;
  tx: string | null;
  error: string | null;
  /** The deadline picked while writing the email, in seconds. */
  deadline: number | null;
  ready: boolean;
  waiting: boolean;
  times: { signed: number; checked?: number; proven?: number; approved?: number; settled?: number };
}
interface Cheated { how: string; refused: boolean; tx: string; reason: string; changed: { amount: string | null; to: string | null } }

const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB");

function checks(r: Request) {
  const gmail = practice() ? "The practice mailbox" : "Gmail";
  const sending = r.status === "sending" || r.status === "unconfirmed";
  const steps: [string, string, number | undefined, boolean][] = [
    [`${gmail} signed this email`, "Nobody can change a word of it now.", r.times.checked, true],
    ["Email addresses hidden", "A private proof shows the email is right without showing who wrote it.", r.times.proven, !r.ready],
    ["Approved with a passkey", "Fingerprint, face or device PIN.", sending || r.status === "done" ? r.times.approved : undefined, r.ready],
    ["Money moved on Stellar", "The contract checked everything above.", r.status === "done" ? r.times.settled : undefined, sending],
  ];
  return h("section", { class: "card" }, h("h2", {}, "Progress"), h("ol", { class: "checks" }, steps.map(([title, text, time, now]) =>
    h("li", { class: time ? "done" : now && (sending || !r.ready) ? "now" : "" },
      time ? icons.done() : now && (sending || !r.ready) ? icons.now() : icons.later(),
      h("div", {}, h("b", {}, title), h("p", { class: "small soft" }, text)),
      time ? h("time", {}, clock(time)) : null))));
}

export const request: Page = ({ config, page, id }) => {
  const due = deadline(config.deadline);
  const root = h("div", { class: "stack narrow" }, h("p", { role: "status" }, "Loading…"));
  /** Stays the same ring from sending to sent, so it can become the check. */
  const top = mark("busy");
  let shown = "";
  let before: string | undefined;
  /** Approved on this page, so the payer is here even when not signed in. */
  let approved = false;
  let r: Request;

  const cheat = (how: string, label: string) =>
    action(label, "Sending it to Stellar…", async () => {
      const c = await post<Cheated>(`/requests/${id}/cheat`, { how });
      const changed = {
        from: r.from, to: c.changed.to ?? r.to, amount: c.changed.amount ?? r.amount,
        ...(c.refused && { forged: c.changed.amount ? "amount" as const : c.changed.to ? "to" as const : "again" as const }),
      };
      root.querySelector(".pay")!.replaceWith(receipt(changed));
      top.remove();
      root.querySelector("h1")!.textContent = c.refused ? "Stellar refused the cheat" : "Stellar accepted it";
      result.replaceChildren(
        h("p", {}, h("b", { class: "error" }, c.refused ? "Refused. " : "Accepted. "), c.reason),
        h("p", {}, h("a", { href: explorer(c.tx), target: "_blank", rel: "noreferrer" }, "See the refusal on Stellar")));
      root.querySelector(".pay")!.scrollIntoView({ block: "nearest" });
    }, "danger");
  const result = h("div", { class: "result stack tight", "aria-live": "polite" });

  const draw = (fresh: boolean) => {
    const expired = r.status === "waiting" && r.now > r.until;
    const title =
      r.status === "done" ? `${r.amount} sent`
      : r.status === "failed" ? "This did not go through"
      : expired ? "This request has expired"
      : r.status === "waiting" ? `${r.kind === "hold" ? "Hold" : "Send"} ${r.amount}?`
      : r.kind === "hold" ? "Locking it…" : "Sending…";
    const preparing = r.status === "waiting" && !expired && !r.ready;
    const sign: State | false = r.status === "done" ? "done" : r.status === "failed" || expired ? "bad" : preparing || r.status !== "waiting" ? "busy" : false;
    if (sign) top.setAttribute("data-state", sign);
    root.replaceChildren(...[
      h("div", { class: "status-top" }, sign && top, h("h1", { "aria-live": "polite" }, title)),
      preparing && h("p", { class: "soft" }, "Getting it ready to approve. We are making the private proof, which takes about 20 seconds."),
      receipt({ from: r.from, to: r.to, amount: r.amount, terms: r.terms, state: r.kind === "hold" ? "Not held" : "Not sent", settled: r.status === "done" ? r.times.settled : undefined, fresh }),
      r.error && r.status !== "done" && h("p", { class: "error" }, r.error),
      expired && h("p", {}, "No money was moved. Send a new email to try again."),
      r.status === "waiting" && !expired && r.ready && h("div", { class: "stack tight" },
        r.kind === "hold" && h("p", { class: "soft" }, `${r.to} is paid when they reply that the work is done and you agree. If they miss the deadline, the money comes back to you.`),
        r.kind === "hold" && due.node,
        action("Approve with my passkey", "Waiting for you…", async () => {
          // Fresh, because the approval's time limit starts at the server's clock.
          r = await get(`/requests/${id}`);
          const time = r.kind === "hold" ? due.seconds() : 0;
          const approval = await approve(r, r.kind, r.kind === "hold" ? held(r.digest, time) : fromHex(r.digest));
          setTimeout(look, 300);
          await post(`/requests/${id}/approve`, { ...approval, time });
          approved = true;
          await look();
        }, "wide"),
        h("p", { class: "small soft" }, "Not you? Close this page. Without your passkey nothing moves.")),
      r.status === "done" && r.waiting && h("p", {}, `${r.to} has no account yet, so the money is waiting for them. You can take it back until they open one.`),
      r.status === "done" && r.kind === "pay" && (r.mine || approved) && tell(r),
      checks(r),
      r.status === "done" && r.tx && h("div", { class: "row" },
        h("a", { class: "button quiet", href: explorer(r.tx), target: "_blank", rel: "noreferrer" }, "See it on Stellar"),
        h("a", { class: "button quiet", href: link("/account") }, "My account")),
      r.status === "done" && r.kind === "pay" && h("section", { class: "card stack cheats" },
        h("div", { class: "stack tight" }, h("h2", {}, "Try to cheat"),
          h("p", { class: "soft" }, "We change this payment and really send it to Stellar. The contract decides.")),
        h("div", { class: "row" }, cheat("amount", "Ask for 100 times more"), cheat("recipient", "Send it to a thief"), cheat("again", "Pay it twice")),
        result),
    ].filter((x): x is HTMLElement => x instanceof Node));
  };
  const look = async (): Promise<number | null> => {
    r = await get<Request>(`/requests/${id}`);
    if (before === undefined) due.reset(r.deadline);
    if (r.kind === "hold" && r.status === "done" && !page.aborted) {
      go(link(`/deal/${id}`));
      return null;
    }
    const expired = r.now > r.until;
    const now = JSON.stringify([r.status, r.ready, r.times, r.error, r.waiting, r.tx, expired, r.mine || approved]);
    // Keep the button's own "waiting" state while the passkey prompt is open.
    if (now !== shown) draw(before !== undefined && before !== "done" && r.status === "done");
    shown = now;
    before = r.status;
    return r.status === "done" || r.status === "failed" ? null : r.status === "waiting" && r.ready ? 3000 : 700;
  };
  look().then((wait) => wait !== null && setTimeout(() => repeat(page, look), wait),
    (e) => {
      const gone = e instanceof Refusal && e.status === 404;
      root.replaceChildren(h("div", { class: "card sheet-page stack" }, h("h1", {}, gone ? "We cannot find this payment" : "Inbux is not answering"),
        h("p", { class: "soft" }, gone ? "The link may be incomplete. Open it again from the email." : "Nothing has moved because of this. Check your connection and reload the page.")));
    });
  return root;
};
