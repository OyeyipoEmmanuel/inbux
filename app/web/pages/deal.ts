/** One deal: what was agreed by email, where it is now, and what the reader can do. */
import { box, get, link, post, practice, Refusal } from "../api.ts";
import { go, type Page } from "../app.ts";
import { again, day, deadline, moved, short as name, span } from "../deals.ts";
import { mark, type State } from "../journey.ts";
import { approve, type ToApprove } from "../passkey.ts";
import { action, explorer, face, h, icons, lines, repeat, sum } from "../ui.ts";

interface View {
  id: string;
  number: string;
  from: string;
  to: string;
  amount: string;
  terms: string;
  stage: number;
  until: number;
  now: number;
  /** A reply came and its proof is being made. */
  reading: boolean;
  /** A reply came, and waits until its sender has an account. */
  paused: boolean;
  /** Seconds the payer has to look at a delivery. */
  review: number;
  history: [number, number, string | null][];
  role: "payer" | "worker" | null;
}
interface Cheated { from: string; refused: boolean; tx: string; reason: string }

const DONE = ["Money locked", "Work delivered by reply", "Payer objected", "Money paid", "Money returned"];

/** The emails that made the deal, as both people see them. */
function thread(d: View) {
  const delivered = d.history.some(([s]) => s === 1);
  const mail = (who: string, first: string, text: string, state: string) =>
    h("li", { class: state }, face(who), h("div", {}, h("p", { class: "small soft" }, who), h("p", {}, first && h("b", {}, first), text)));
  return h("ol", { class: "thread" },
    mail(d.from, `Hold ${d.amount} for ${d.to}${d.terms ? `: ${d.terms}` : ""}`, "", ""),
    delivered ? mail(d.to, "Done", " and the work, as a reply to that email", "")
      : mail(d.to, "", d.reading ? "The reply is here. We are making the private proof, about 20 seconds." : d.stage === 0 ? "No reply that says “Done” yet" : "Did not deliver", "faint"));
}

export const deal: Page = ({ config, page, id }) => {
  const root = h("div", { class: "stack narrow" }, h("p", { role: "status" }, "Loading…"));
  const top = mark("busy");
  const result = h("div", { class: "result stack tight", "aria-live": "polite" });
  let shown = "";
  let d: View;

  const step = (what: "release" | "object" | "refund", label: string, style = "") =>
    action(label, "Waiting for you…", async () => {
      const view = await get<ToApprove & { number: string }>(`/deals/${id}/${what}`);
      const number = new Uint8Array(8);
      new DataView(number.buffer).setBigUint64(0, BigInt(view.number));
      await post(`/deals/${id}/${what}`, await approve(view, what, number));
      await look();
    }, style);
  /** Asks for a later deadline. */
  const later = deadline(Math.min(config.deadline, 86_400), "New deadline");
  let asking = false;
  let given = false;
  const ask = (open: boolean) => () => {
    asking = open;
    draw();
  };
  const moreTime = () => h("section", { class: "card stack" }, h("h2", {}, "Give more time"), later.node,
    h("div", { class: "row" }, action("Approve the new deadline", "Waiting for you…", async () => {
      const until = later.until();
      const view = await get<ToApprove & { number: string }>(`/deals/${id}/more_time`);
      await post(`/deals/${id}/more_time`, { ...(await approve(view, "more time", moved(view.number, until))), until });
      await look();
    }), h("button", { type: "button", class: "quiet", onclick: ask(false) }, "Not now")));
  const repeatDeal = () => h("button", { type: "button", onclick: () => {
    again.keep({ amount: d.amount, to: d.to, terms: d.terms });
    go(link("/account"));
  } }, "Make this deal again");
  const cheat = (how: string, label: string) =>
    action(label, "Making the proof…", async () => {
      const c = await post<Cheated>(`/box/${box()}/reply`, { deal: id, how });
      result.replaceChildren(
        h("p", {}, h("b", { class: "error" }, c.refused ? "Refused. " : "Accepted. "), c.reason),
        h("p", {}, h("a", { href: explorer(c.tx), target: "_blank", rel: "noreferrer" }, "See the refusal on Stellar")));
    }, "danger");

  const words = (): { state: State; title: string; text: string; can?: (Node | false)[] } => {
    const [payer, worker] = [name(d.from), name(d.to)];
    const mine = d.role === "worker";
    switch (d.stage) {
      case 0:
        return {
          state: d.reading ? "busy" : "you", title: mine ? `${d.amount} is held for you` : `${d.amount} is held for ${worker}`,
          text: d.paused ? (mine ? "Your reply is here. Open your account, and it counts by itself." : `${worker} replied, and is opening an account to be paid.`)
            : mine ? `When the work is done, reply to our email with the word Done and attach it. If nothing arrives by ${day(d.until)}, ${payer} gets the money back.`
            : `${given ? "The new deadline is saved. " : ""}The money is locked on Stellar. If ${worker} does not deliver by ${day(d.until)}, it comes back by itself.`,
          can: mine ? [step("refund", "Give the money back", "quiet")] : [!asking && d.now < d.until && h("button", { type: "button", onclick: ask(true) }, "Give more time"), step("release", "Pay now", "quiet")],
        };
      case 1:
        return mine
          ? { state: "busy", title: "Your delivery counts", text: `${payer} has until ${day(d.until)} to look at it. If they say nothing, you are paid by itself.` }
          : { state: "you", title: "Is it what you asked for?", text: `Look at ${worker}’s reply in your inbox. If you do nothing, they are paid on ${day(d.until)}.`,
            can: [step("release", `Pay ${d.amount}`), step("object", "Something is wrong", "danger")] };
      case 2:
        return { state: "bad", title: "The money stays locked", text: `${mine ? `${payer} objected` : "You objected"}. Talk it over in your email. It moves when ${mine ? "they pay" : "you pay"}, or when ${mine ? "you give" : `${worker} gives`} it back.`,
          can: mine ? [step("refund", "Give the money back")] : [step("release", `Pay ${d.amount}`)] };
      case 3:
        return { state: "done", title: mine ? `You have ${d.amount}` : `${d.amount} paid to ${worker}`, text: "The deal is finished." };
      default:
        return { state: "bad", title: mine ? `${d.amount} went back to ${payer}` : `You have your ${d.amount} back`, text: "The deal has ended.", can: mine ? [] : [repeatDeal()] };
    }
  };

  const draw = () => {
    const { state, title, text, can } = words();
    later.comesAfter(d.until);
    top.setAttribute("data-state", state);
    const actions = can?.filter((x): x is Node => x instanceof Node) ?? [];
    root.replaceChildren(...[
      h("div", { class: "status-top" }, top, h("h1", { "aria-live": "polite" }, title)),
      h("p", { class: "soft" }, text),
      actions.length > 0 && h("div", { class: "row steps-row" }, actions),
      asking && d.stage === 0 && d.role !== "worker" && moreTime(),
      h("section", { class: "card" }, h("h2", {}, "The agreement"), thread(d),
        lines([["Amount", h("b", {}, ...sum(d.amount))], ...(d.stage < 2 ? [[d.stage === 0 ? "Deadline" : "Paid by itself", day(d.until)] as [string, string]] : []), ["Time to object", span(d.review)]])),
      h("section", { class: "card" }, h("h2", {}, "On Stellar"), h("ol", { class: "checks" }, d.history.map(([stage, time, tx], i) =>
        h("li", { class: "done" }, icons.done(), h("div", {}, h("b", {}, i > 0 && stage === 0 ? "More time given" : DONE[stage]!),
          tx && h("p", { class: "small" }, h("a", { href: explorer(tx), target: "_blank", rel: "noreferrer" }, "See the transaction"))),
        h("time", {}, new Date(time).toLocaleTimeString("en-GB")))))),
      practice() && d.stage === 0 && !d.reading && h("section", { class: "card stack cheats" },
        h("div", { class: "stack tight" }, h("h2", {}, "Try to cheat"),
          h("p", { class: "soft" }, "Both are genuine emails with a valid signature and a real proof. We send them to Stellar, and the contract decides.")),
        h("div", { class: "row" }, cheat("stranger", "Reply as a stranger"), cheat("elsewhere", "Use Joanne’s reply to another email")), result),
      h("div", { class: "row" }, h("a", { class: "button quiet", href: link("/account") }, "My account")),
    ].filter((x): x is HTMLElement => x instanceof Node));
  };
  const look = async (): Promise<number | null> => {
    const before = d?.until;
    d = await get<View>(`/deals/${id}`);
    // The form closes the moment the deadline moves, so nobody approves it twice.
    if (asking && d.until !== before) {
      asking = false;
      given = true;
      later.reset();
    }
    const now = JSON.stringify([d.stage, d.until, d.reading, d.paused, d.role, d.history]);
    // Buttons keep their own "waiting" state while nothing changes.
    if (now !== shown) draw();
    shown = now;
    return d.stage >= 3 ? null : d.reading ? 1000 : 3000;
  };
  look().then((wait) => wait !== null && setTimeout(() => repeat(page, look), wait), (e) => {
    const gone = e instanceof Refusal && e.status === 404;
    root.replaceChildren(h("div", { class: "card sheet-page stack" }, h("h1", {}, gone ? "We cannot find this deal" : "Inbux is not answering"),
      h("p", { class: "soft" }, gone ? "The link may be incomplete. Open it again from the email." : "Nothing has moved because of this. Check your connection and reload the page.")));
  });
  return root;
};
