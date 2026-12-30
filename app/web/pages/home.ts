import { link, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { hero } from "../hero.ts";
import { face, fingerprint, h, icons, lines, receipt, sum } from "../ui.ts";
import { signInButton } from "./open.ts";

const SUBJECT = "Send $20 to joanne@gmail.com";
/** What people might send, and why. */
const REASONS = [["Rent", 450, "tunde"], ["Pocket money", 15, "lucy"], ["Dinner last night", 32, "maria"], ["Logo design", 280, "kofi"], ["School fees", 300, "ben"], ["Concert ticket", 65, "ada"]] as const;
const COMPARED = [
  ["To send", "A wallet app, 12 secret words, and coins for the fees", "Your Gmail and your fingerprint"],
  ["To get paid", "Their own wallet and a 56-character address", "Their Gmail address"],
  ["To pay for work", "Pay first and hope, or trust a middleman", "Locked until they reply “Done” and you approve"],
  ["If they are not ready", "You wait until they are", "The money waits for them, and you can take it back"],
  ["If you lose your phone", "Only the 12 words bring it back", "One email and a new passkey"],
] as const;
/** One deal, as the conversation that makes it. */
const TALK = [
  ["maria", "Hold $200 for joanne@gmail.com: logo", "The money is locked on Stellar", icons.lock],
  ["joanne", "Done! The logo is attached.", "Her reply is the delivery", icons.mail],
  ["maria", "Pay", "One fingerprint, and Joanne has it", icons.done],
] as const;
const PROMISES = [
  ["If the work never comes", "The money goes back to Maria after the deadline."],
  ["If Maria goes silent", "Joanne is paid after 7 days, without asking anyone."],
  ["If they disagree", "The money stays locked until one of them gives in. We cannot decide or take it."],
] as const;
/** What a cheat tries, and what the contract answers. */
const CHEATS = [
  ["Change $20 to $2,000", "The email says something else"],
  ["Send it to a thief", "The email says something else"],
  ["Pay it twice", "This email was already used"],
  ["Deliver with a reply from another conversation", "Not a reply to the email that made the deal"],
] as const;
const QUESTIONS = [
  ["Is this real money?", "Not yet. Inbux runs on Stellar’s test network, with test dollars. Every new account gets $50 to try it."],
  ["What if we disagree about the work?", "Object within 7 days and the money stays locked until you pay or the other person gives it back. The contract can see that a reply came, not whether the work is good."],
  ["Can I change a deadline later?", "Yes. Until it passes, you can give the other person more time with your fingerprint. You can never give them less."],
  ["Can Inbux read my inbox?", "No. We only see the emails you send to us, and we never ask for your Gmail password."],
  ["What if they never open an account?", "The money waits for them. Until they open one, you can take it back."],
  ["What if someone gets into my Gmail?", "They still need your fingerprint or face to pay anyone. If they ask for a new passkey, it takes 7 days. We warn you, and your current passkey can cancel it."],
  ["What if Inbux shuts down?", "You can still take your money out. Our rescue tool needs only your Gmail and your recovery code, and none of our servers."],
  ["Does it work with other email?", "Only Gmail for now. Without one, practice mode gives you a stand-in mailbox."],
] as const;

/** Its screens are drawn in full, so they always look like the real pages. */
const phone = (screens: Node[]) =>
  h("div", { class: "phone", "aria-hidden": "true" }, h("div", { class: "glass" }, h("p", { class: "clock" }, "9:41", h("i", {})), screens));

export const home: Page = ({ config, page, shown }) => {
  if (practice()) {
    return h("div", { class: "stack" },
      h("h1", {}, "Try it without your own email"),
      h("p", { class: "lead" }, "The mailbox on this page stands in for Gmail. Your fingerprint, the private proof and the payment on Stellar’s test network are real."),
      h("div", { class: "row" }, h("a", { class: "button", href: link("/open") }, "Open a practice account"), signInButton()),
      receipt({ from: "maria@gmail.com", to: "joanne@gmail.com", amount: "$20", state: "Example" }));
  }

  const start = config.open ? { text: "Open my account", href: "/open" } : { text: "Try it yourself", href: "/practice" };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const top = hero(still, start, config.address);
  const outside = { target: "_blank", rel: "noreferrer" };

  const screen = (title: string, ...children: Node[]) => h("div", { class: "screen" }, h("p", { class: "screen-title" }, title), ...children);
  const steps = [
    { title: "Send an email", text: `Write to ${config.address} from the Gmail you already have.`,
      screen: screen("New message", lines([["To", config.address], ["Subject", h("b", { "data-type": SUBJECT }, SUBJECT)]]), h("span", { class: "key" }, "Send")) },
    { title: "Approve it", text: "We reply with a link. Use your fingerprint or face. Nothing moves before that.",
      screen: screen("Approve payment", h("p", { class: "ask-sum" }, sum("$20")), lines([["To", "joanne@gmail.com"], ["Fee", "$0"]]),
        h("div", { class: "touch" }, fingerprint("ghost"), fingerprint())) },
    { title: "They have the money", text: "Joanne gets an email, even if she has never heard of us. She opens her account and the money is there.",
      screen: screen("Joanne’s inbox", h("div", { class: "note" }, h("b", {}, "maria@gmail.com sent you $20"), h("span", {}, "Open your account to use it.")),
        h("p", { class: "received" }, "+$20", h("span", { class: "cents" }, ".00")), h("span", { class: "key" }, "Open my account")) },
  ];
  const title = (text: string) => h("h2", { class: "title", "data-title": true }, text);
  const feature = (name: string, text: string, ...art: Node[]) =>
    h("article", { class: "feature" }, h("div", { class: "feature-text" }, h("h3", {}, name), h("p", {}, text)), h("div", { class: "feature-art" }, ...art));
  const reasons = (copy: boolean) => h("div", { class: "subjects-set", ...(copy && { "aria-hidden": "true" }) }, REASONS.map(([why, n, who]) =>
    h("div", { class: "subject-row" }, face(who), h("p", {}, h("b", {}, `Send $${n} to ${who}@gmail.com`), h("span", {}, why)))));

  const node = h("div", { class: "home" },
    top.node,

    h("section", { class: "story", id: "how" },
      h("div", { class: "story-in" },
        h("div", { class: "story-text" }, h("h2", { class: "title" }, "Three steps, one email"),
          h("ol", { class: "steps" }, steps.map((s) => h("li", { class: "step on" }, h("h3", {}, s.title), h("p", {}, s.text))))),
        phone(steps.map((s) => s.screen)))),

    h("section", { class: "deals", id: "deals" },
      h("div", { class: "head" }, title("Agree on a job by replying to an email"),
        h("p", { class: "lead" }, "Lock the money first, pay when the work is done. The contract checks that the reply comes from the right person, to that exact email."),
        h("div", { class: "row" }, h("a", { class: "button big", href: "/practice" }, "Try both sides"))),
      h("ol", { class: "talk", "data-rise": true }, TALK.map(([who, says, means, sign]) =>
        h("li", { class: who === "joanne" ? "other" : "" }, face(who), h("div", {}, h("p", { class: "talk-says" }, says), h("p", { class: "talk-means" }, sign(), means))))),
      h("div", { class: "promises", "data-rise": true }, PROMISES.map(([when, then]) => h("article", {}, h("h3", {}, when), h("p", { class: "soft" }, then))))),

    h("section", { class: "features" },
      h("div", { class: "head" }, title("Built for paying people, not wallets"),
        h("p", { class: "lead" }, "Digital dollars that move like an email and settle on Stellar.")),
      h("div", { class: "bento", "data-rise": true },
        feature("Pay anyone with a Gmail", "If you know their email address, you can pay them.", h("div", { class: "subjects" }, h("div", { class: "subjects-in" }, reasons(false), reasons(true)))),
        feature("They don’t need an account yet", "The money waits for them. Until they open one, you can take it back.",
          h("div", { class: "panel" }, h("span", { class: "pill" }, "Waiting"), h("p", { class: "panel-sum" }, sum("$20")), h("p", { class: "soft" }, "for joanne@gmail.com"), h("span", { class: "panel-key" }, "Take back"))),
        feature("A receipt anyone can check", "Every payment is a public record on Stellar, without your address in it.",
          h("div", { class: "panel" }, h("span", { class: "pill good" }, icons.done(), "Settled"), h("p", { class: "panel-sum" }, sum("$20")),
            lines([["From", h("span", { class: "mono" }, "7f3a91c4…52d6")], ["To", h("span", { class: "mono" }, "c81e04b7…9a3f")]]),
            config.examples.paid && h("a", { href: config.examples.paid, ...outside }, "See a real payment", icons.out()))),
        feature("Move it to any Stellar wallet", "Put a wallet’s address in the subject instead of a name. The money is yours to take.",
          h("div", { class: "move" }, h("span", { class: "move-node" }, icons.logo(), "Inbux"), h("span", { class: "wire" }, h("i", {})), h("span", { class: "move-node" }, icons.wallet(), "Your wallet"))))),

    h("section", { class: "safe", id: "safety" },
      h("div", { class: "head center" }, title("It takes your Gmail and your passkey"),
        h("p", { class: "lead" }, "One without the other moves nothing, whatever the amount. The contract on Stellar checks both. We cannot move your money either.")),
      h("div", { class: "locks" },
        h("div", { class: "lock" }, icons.mail(), h("p", {}, h("b", {}, "Gmail’s signature"), h("span", {}, "Proves the email is yours, word for word"))),
        h("div", { class: "lock" }, fingerprint("solid"), h("p", {}, h("b", {}, "Your passkey"), h("span", {}, "Your fingerprint or face, on your device"))),
        h("div", { class: "beams", "aria-hidden": "true" }, h("i", {}), h("i", {}), h("i", {})),
        h("div", { class: "vault" }, h("p", { class: "vault-top" }, icons.lock(), "Contract on Stellar"),
          ["Signed by Gmail", "Approved by the owner", "Not used before", "Amount and name match"].map((t) => h("p", { class: "check" }, icons.done(), t)),
          h("p", { class: "vault-end" }, h("span", {}, "Money moves"), h("b", {}, "$20.00")))),
      h("div", { class: "guards", "data-rise": true },
        h("article", {}, h("p", { class: "hide mono", "data-from": "maria@gmail.com", "data-to": "7f3a91c4e08b52d6" }, "7f3a91c4e08b52d6"),
          h("h3", {}, "Your address stays private"), h("p", {}, "Stellar sees a number. A private proof shows it is right without showing who you are.")),
        h("article", {}, h("p", { class: "week", "aria-hidden": "true" }, h("i", {}), h("span", {}, "Day 1"), h("span", {}, "Day 7")),
          h("h3", {}, "Lost your phone?"), h("p", {}, "Make a new passkey and send one email. It takes over after 7 days. We warn you, and your old one can cancel it.")),
        h("article", {}, h("p", { class: "shell mono" }, h("span", {}, "rescue withdraw"), h("b", {}, "Sent $50 to your wallet.")),
          h("h3", {}, "It works without us"), h("p", {}, "If Inbux disappears, a small tool gets your money out with your Gmail and your recovery code.")))),

    h("section", { class: "compare" },
      h("div", { class: "head" }, title("Everything it takes, side by side")),
      h("div", { class: "table", role: "table", "aria-label": "Usual crypto payment and Inbux" },
        h("div", { role: "row", class: "table-head" }, h("span", { role: "columnheader" }), h("span", { role: "columnheader" }, "The usual crypto payment"), h("span", { role: "columnheader" }, icons.logo(), "Inbux")),
        COMPARED.map(([what, usual, ours]) => h("div", { role: "row" }, h("b", { role: "rowheader" }, what), h("span", { role: "cell" }, usual), h("span", { role: "cell" }, ours))))),

    h("section", { class: "heist", id: "cheat" },
      h("div", { class: "head" }, title("Go on, try to steal it"),
        h("p", { class: "lead" }, "Make a payment, then tamper with it. Our site really sends the forgery to Stellar, and the contract decides."),
        h("div", { class: "row" }, h("a", { class: "button big", href: "/practice" }, "Try to cheat"),
          config.examples.refused && h("a", { class: "button quiet big", href: config.examples.refused, ...outside }, "See a real refusal"))),
      h("div", { class: "tries" }, h("p", { class: "tries-top" }, h("span", {}, "Tampered payment"), h("span", {}, "Contract")),
        CHEATS.map(([what, why]) => h("div", { class: "try" }, h("p", {}, h("b", {}, what), h("span", {}, why)), h("span", { class: "pill bad" }, "Refused"))))),

    h("section", { class: "asked", id: "questions" }, title("Questions"),
      h("div", { class: "answers" }, QUESTIONS.map(([q, a]) => h("details", { name: "asked" }, h("summary", {}, q, h("i", { "aria-hidden": "true" })), h("p", {}, a))))),

    h("footer", { class: "foot" },
      h("div", { class: "foot-call" }, title("Your next payment is one email away"),
        h("div", { class: "row" }, h("a", { class: "button big white", href: start.href }, start.text), h("a", { class: "button big clear", href: "/account" }, "Sign in"))),
      h("nav", { "aria-label": "Footer" },
        h("a", { class: "brand", href: "/" }, icons.logo(), "Inbux"),
        h("div", {}, h("h3", {}, "Product"), h("a", { href: "#how" }, "How it works"), h("a", { href: "#deals" }, "Deals"), h("a", { href: "#safety" }, "Security"), h("a", { href: "#cheat" }, "Try to cheat"), h("a", { href: "/practice" }, "Practice mode")),
        h("div", {}, h("h3", {}, "Account"), h("a", { href: start.href }, start.text), h("a", { href: "/account" }, "Sign in"), h("a", { href: "/recover" }, "Lost my passkey"))),
      h("p", { class: "foot-end" }, "Inbux runs on Stellar’s test network. No real money is used."),
      h("div", { class: "word", "aria-hidden": "true" }, [..."inbux"].map((c) => h("span", {}, h("i", {}, c))))));

  shown(() => {
    fitWord(node.querySelector(".word")!, page);
    void top.begin(page);
    return import("../motion.ts").then((m) => m.animate(node, page)).catch((e) => {
      console.error(e);
      top.node.classList.remove("wait");
    });
  });
  return node;
};

/** Makes the name exactly as wide as the page. */
function fitWord(word: HTMLElement, page: AbortSignal) {
  const fit = () => {
    const now = parseFloat(getComputedStyle(word).fontSize);
    const letters = [...word.children].reduce((sum, el) => sum + el.getBoundingClientRect().width, 0);
    const room = word.parentElement!.clientWidth - 2 * Math.max(16, innerWidth * 0.02);
    if (letters) word.style.fontSize = `${(now * room) / letters}px`;
  };
  const watch = new ResizeObserver(fit);
  watch.observe(word.parentElement!);
  document.fonts.ready.then(fit);
  page.addEventListener("abort", () => watch.disconnect());
}
