import { link, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { appToInstall, coin, joanne, walletToSetUp, wordsToKeep } from "../art.ts";
import { hero } from "../hero.ts";
import { card, fingerprint, h, icons, rings } from "../ui.ts";
import { signInButton } from "./open.ts";

const SUBJECT = "Send $20 to joanne@gmail.com";
/** What people might send, and why. */
const REASONS = [
  [["Rent", 450, "landlord.tunde"], ["Pocket money", 15, "little.sis"], ["Dinner last night", 32, "maria"], ["Logo design", 280, "kofi.draws"], ["Sending it home", 120, "mum"], ["Concert ticket", 65, "ada"]],
  [["Birthday", 50, "grandpa.joe"], ["First sale", 24, "handmade.by.li"], ["Guitar lesson", 40, "teacher.sam"], ["Shared taxi", 9, "priya"], ["School fees", 300, "nephew.ben"], ["Bug fixed", 150, "dev.noor"]],
] as const;
const OLD_WAY = ["Choose a wallet app", "Install it", "Write down 12 secret words", "Buy coins to pay the fees", "Ask them to do all of that too",
  "Get their 56-character address", "Send a small test first", "Send the rest", "Hope the address was right"];
const QUESTIONS = [
  ["Can Inbux read my inbox?", "No. We only see the emails you send to us, and we never ask for your Gmail password."],
  ["What if they never open an account?", "The money waits for them. Until they open one, you can take it back."],
  ["What if someone gets into my Gmail?", "They still need your fingerprint or face to pay anyone. If they ask for a new passkey, it takes 7 days. We warn you, and your current passkey can cancel it."],
  ["What if Inbux shuts down?", "You can still take your money out. Our rescue tool needs only your Gmail and your recovery code, and none of our servers."],
  ["Does it work with other email?", "Only Gmail for now."],
] as const;

export const home: Page = ({ config, page, shown }) => {
  if (practice()) {
    return h("div", { class: "stack" },
      h("h1", {}, "Try it without your own email"),
      h("p", { class: "lead" }, "The mailbox on this page stands in for Gmail. Your fingerprint, the private proof and the payment on Stellar are real."),
      h("div", { class: "row" }, h("a", { class: "button", href: link("/open") }, "Open a practice account"), signInButton()),
      card({ from: "maria@gmail.com", to: "joanne@gmail.com", amount: "$20" }));
  }

  const start = config.open ? { text: "Open my account", href: "/open" } : { text: "Try it yourself", href: "/practice" };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const top = hero(config.address, still,
    h("a", { class: "button big", href: start.href }, start.text), h("a", { class: "button white big", href: "#how" }, "See how it works"));

  const screen = (title: string, ...children: Node[]) => h("div", { class: "screen" }, h("p", { class: "screen-title" }, title), ...children);
  const steps = [
    { title: "Send an email", text: `Write to ${config.address} from the Gmail you already have. The subject says it all.`,
      screen: screen("New message",
        h("p", { class: "line" }, h("span", {}, "To"), config.address),
        h("p", { class: "line subject" }, h("span", {}, "Subject"), h("b", { "data-type": SUBJECT }, SUBJECT)),
        h("span", { class: "key" }, "Send")) },
    { title: "Approve it", text: "We reply with a link. Touch the sensor or look at your phone. Nothing moves before that.",
      screen: screen("Send $20 to Joanne?", h("div", { class: "print" }, fingerprint("ghost"), fingerprint(), h("span", { class: "ok" }, icons.done())), h("span", { class: "key" }, "Approved")) },
    { title: "She has the money", text: "It takes seconds. Joanne gets an email, even if she has never heard of us.",
      screen: screen("Joanne’s inbox",
        h("div", { class: "note" }, h("b", {}, "maria@gmail.com sent you $20"), h("span", {}, "Open your account to use it.")),
        h("p", { class: "received", "data-received": true }, "$20"), h("span", { class: "key" }, "Open my account")) },
  ];

  const node = h("div", { class: "home" },
    top.node,

    h("section", { class: "meet" },
      h("div", { class: "meet-in" },
        h("div", { class: "meet-text" },
          h("h2", { class: "title" }, "Joanne has never used crypto"),
          h("p", { class: "lead" }, "What she needs to get paid:"),
          h("ul", {}, ["An app", "A wallet", "Twelve secret words"].map((t) => h("li", {}, h("span", {}, t)))),
          h("p", { class: "title just" }, "Just her email address")),
        h("div", { class: "meet-art" }, joanne(),
          h("div", { class: "thing one" }, appToInstall()), h("div", { class: "thing two" }, walletToSetUp()), h("div", { class: "thing three" }, wordsToKeep()),
          h("div", { class: "note bubble" }, h("b", {}, "maria@gmail.com sent you $20"), h("span", {}, "Just now"))))),

    h("section", { class: "story", id: "how" },
      h("div", { class: "story-in" },
        h("div", { class: "steps" }, steps.map((s) => h("div", { class: "step" }, h("h2", {}, s.title), h("p", { class: "lead" }, s.text))),
          h("div", { class: "dots", "aria-hidden": "true" }, steps.map(() => h("span", {}, h("i", {}))))),
        h("div", { class: "phone", "aria-hidden": "true" }, h("div", { class: "glass" }, steps.map((s) => s.screen))))),

    h("section", { class: "wall" },
      h("h2", { class: "title", "data-title": true }, "If they have a Gmail, you can pay them"),
      h("div", { class: "belts" }, REASONS.map((row) => h("div", { class: "belt" }, h("div", { class: "belt-in" },
        // Twice, so that the belt never ends.
        [0, 1].map((copy) => h("div", { class: "belt-set", ...(copy && { "aria-hidden": "true" }) },
          row.map(([why, n, who]) => h("article", { class: "slip" }, h("span", { class: "face", "aria-hidden": "true" }, who[0]!.toUpperCase()),
            h("p", {}, h("span", {}, why), h("b", {}, `Send $${n} to ${who}@gmail.com`))))))))))),

    h("section", { class: "versus" },
      h("h2", { class: "title", "data-title": true }, "Nine steps, or one email"),
      h("div", { class: "versus-in" },
        h("div", { class: "old" }, h("h3", {}, "Sending crypto the usual way"), h("ol", {}, OLD_WAY.map((t) => h("li", {}, h("span", {}, t))))),
        h("div", { class: "new" }, rings(), h("h3", {}, "Sending it with Inbux"),
          h("div", { class: "one-line" }, h("span", { class: "face", "aria-hidden": "true" }, icons.mail()), h("p", {}, SUBJECT)),
          h("p", { class: "huge" }, "Done.")))),

    h("section", { class: "safe", id: "safety" },
      h("h2", { class: "title", "data-title": true }, "A thief in your Gmail can’t just spend your money"),
      h("div", { class: "bento", "data-rise": true },
        h("article", { class: "tile wide blue" }, h("div", {}, h("h3", {}, "Your fingerprint, every time"),
          h("p", {}, "Every payment needs an email from you and your fingerprint or face, whatever the amount. The contract on Stellar checks both. We cannot move your money either.")),
          h("div", { id: "fingerprint" }, fingerprint())),
        h("article", { class: "tile" }, h("div", { class: "hide mono", "data-from": "maria@gmail.com", "data-to": "7f3a91c4e08b52d6" }, "7f3a91c4e08b52d6"),
          h("div", {}, h("h3", {}, "Your address stays private"), h("p", {}, "Stellar sees a number. A private proof shows it is right without showing who you are."))),
        h("article", { class: "tile" }, h("div", { class: "week" }, h("i", {}), h("span", {}, "Day 1"), h("span", {}, "Day 7")),
          h("div", {}, h("h3", {}, "Lost your phone?"), h("p", {}, "Make a new passkey and send one email. It takes over after 7 days. We warn you, and your old one can cancel it."))),
        h("article", { class: "tile wide" }, h("div", {}, h("h3", {}, "It works without us"),
          h("p", {}, "If Inbux disappears, a small tool gets your money out with your Gmail and your recovery code. No server of ours is involved.")),
          h("p", { class: "shell mono" }, h("span", {}, "npm run rescue -- withdraw"), h("b", {}, "Sent $50 to your wallet."))))),

    h("section", { class: "heist", id: "cheat" },
      h("div", { class: "heist-text" },
        h("h2", { class: "title", "data-title": true }, "Go on, try to steal it"),
        h("p", { class: "lead" }, "Make a payment, then change $20 to $2,000. Our site really sends the forgery to Stellar, and the contract decides."),
        h("div", { class: "row" }, h("a", { class: "button big", href: start.href }, "Try to cheat"),
          config.examples.refused && h("a", { class: "button quiet big", href: config.examples.refused, target: "_blank", rel: "noreferrer" }, "See a real refusal"))),
      h("div", { class: "ticket" },
        h("p", { class: "soft" }, "Maria pays Joanne"),
        h("p", { class: "huge", "data-amount": true }, "$2,000"),
        h("p", { class: "status" }, "The contract compared it with what Gmail signed"),
        h("div", { class: "stamped" }, "Refused"))),

    h("section", { class: "numbers", "data-rise": true },
      h("div", {}, h("p", { class: "huge" }, h("span", { "data-count": "5" }, "5"), "s"), h("p", { class: "soft" }, "is typical for the money to arrive once you approve")),
      h("div", {}, h("p", { class: "huge" }, "$0"), h("p", { class: "soft" }, "in fees for you. We pay what the network charges")),
      h("div", {}, h("p", { class: "huge" }, "0"), h("p", { class: "soft" }, "apps for the other person to install"))),

    h("section", { class: "asked" },
      h("h2", { class: "title", "data-title": true }, "Good questions"),
      h("div", { class: "answers", "data-rise": true }, QUESTIONS.map(([q, a]) => h("details", { name: "asked" }, h("summary", {}, q, h("i", { "aria-hidden": "true" })), h("p", {}, a))))),

    h("footer", { class: "foot" }, rings(),
      h("div", { class: "foot-top" },
        h("div", { class: "foot-call" }, h("h2", { class: "title", "data-title": true }, "Your next payment is one email away"),
          h("a", { class: "button big white", href: start.href }, start.text)),
        h("nav", { "aria-label": "Footer" },
          h("div", {}, h("h3", {}, "Inbux"), h("a", { href: "#how" }, "How it works"), h("a", { href: "#safety" }, "Safety"), h("a", { href: "#cheat" }, "Try to cheat")),
          h("div", {}, h("h3", {}, "Your account"), h("a", { href: start.href }, start.text), h("a", { href: "/account" }, "Sign in"), h("a", { href: "/recover" }, "Lost my passkey")))),
      h("div", { class: "word", role: "img", "aria-label": "Inbux" }, [..."INBUX"].map((c) => h("span", { "aria-hidden": "true" }, h("i", {}, c, c === "U" && coin()))))));

  shown(() => void draw());
  const draw = async () => {
    fitWord(node.querySelector(".word")!, page);
    // The words do not wait for the 3D graphics, and the page works without either.
    import("../motion.ts").then((m) => m.animate(node, page)).catch((e) => {
      console.error(e);
      top.node.classList.remove("wait");
    });
    const graphics = import("../scene.ts").then(async ({ start }) => {
      await document.fonts.load("800 20px Onest");
      if (!page.aborted) {
        top.scene.born = performance.now();
        start(top.canvas, page, still, top.scene);
      }
    }).catch(() => top.canvas.remove());
    await graphics;
    await top.begin(page);
  };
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
