import { link, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { card, fingerprint, h, icons, rings } from "../ui.ts";
import { signInButton } from "./open.ts";

const SUBJECT = "Send 20 USDC to joanne@gmail.com";

export const home: Page = ({ config, page, shown }) => {
  if (practice()) {
    return h("div", { class: "stack" },
      h("h1", {}, "Try it without your own email"),
      h("p", { class: "lead" }, "The mailbox on this page stands in for Gmail. Your fingerprint, the private proof and Stellar’s test network are real."),
      h("div", { class: "row" }, h("a", { class: "button", href: link("/open") }, "Open a practice account"), signInButton()),
      card({ from: "maria@gmail.com", to: "joanne@gmail.com", amount: "$20" }));
  }

  const begin = config.open ? { text: "Open my account", href: "/open" } : { text: "Try it now", href: "/practice" };
  const canvas = h("canvas", { "aria-hidden": "true" });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const screen = (title: string, ...children: Node[]) => h("div", { class: "screen" }, h("p", { class: "screen-title" }, title), ...children);
  const steps = [
    { title: "Send an email", text: `Write to ${config.address} from the Gmail you already have. The subject says it all.`,
      screen: screen("New message",
        h("p", { class: "line" }, h("span", {}, "To"), config.address),
        h("p", { class: "line subject" }, h("span", {}, "Subject"), h("b", { "data-type": SUBJECT }, SUBJECT)),
        h("span", { class: "key" }, "Send")) },
    { title: "Approve it", text: "We reply with a link. Touch the sensor or look at your phone. Nothing moves before that.",
      screen: screen("Send $20 to Joanne?", h("div", { class: "print" }, fingerprint(), h("span", { class: "ok" }, icons.done())), h("span", { class: "key" }, "Approved")) },
    { title: "She has the money", text: "It takes seconds. Joanne gets an email, even if she has never heard of us.",
      screen: screen("Joanne’s inbox",
        h("div", { class: "note" }, h("b", {}, "maria@gmail.com sent you $20"), h("span", {}, "Open your account to use it.")),
        h("p", { class: "received", "data-received": true }, "$20"), h("span", { class: "key" }, "Open my account")) },
  ];

  const node = h("div", { class: "home" },
    h("section", { class: `hero${still ? "" : " wait"}` },
      h("div", { class: "hero-text" },
        h("h1", {}, "Your email is now your money account"),
        h("p", { class: "lead rise" }, "Send digital dollars from your own Gmail to any Gmail address. They need no app and no wallet."),
        h("div", { class: "row rise" }, h("a", { class: "button big", href: begin.href }, begin.text), h("a", { class: "button quiet big", href: "#how" }, "See how it works")),
        h("p", { class: "small soft rise" }, config.open ? ["Rather not use your email? ", h("a", { href: "/practice" }, "Try practice mode")] : "Runs on Stellar’s test network with test dollars.")),
      canvas),

    h("section", { class: "statement" },
      h("p", {}, "Joanne has never used crypto. She has no app, no wallet and no twelve secret words to lose. She has an email address. That is all she needs to get paid.")),

    h("section", { class: "story", id: "how" },
      h("div", { class: "story-in" },
        h("div", { class: "steps" }, steps.map((s) => h("div", { class: "step" }, h("h2", {}, s.title), h("p", { class: "lead" }, s.text))),
          h("div", { class: "dots", "aria-hidden": "true" }, steps.map(() => h("span", {}, h("i", {}))))),
        h("div", { class: "phone", "aria-hidden": "true" }, h("div", { class: "glass" }, steps.map((s) => s.screen))))),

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
        h("div", { class: "row" }, h("a", { class: "button big", href: begin.href }, "Try to cheat"),
          config.examples.refused && h("a", { class: "button quiet big", href: config.examples.refused, target: "_blank", rel: "noreferrer" }, "See a real refusal"))),
      h("div", { class: "ticket" },
        h("p", { class: "soft" }, "Maria pays Joanne"),
        h("p", { class: "huge", "data-amount": true }, "$2,000"),
        h("p", { class: "status" }, "The contract compared it with what Gmail signed"),
        h("div", { class: "stamped" }, "Refused"))),

    h("section", { class: "numbers", "data-rise": true },
      h("div", {}, h("p", { class: "huge" }, h("span", { "data-count": "5" }, "5"), "s"), h("p", { class: "soft" }, "for Stellar to move the money, measured on the test network")),
      h("div", {}, h("p", { class: "huge" }, "$0"), h("p", { class: "soft" }, "in fees for you. We pay what the network charges")),
      h("div", {}, h("p", { class: "huge" }, "0"), h("p", { class: "soft" }, "apps for the other person to install"))),

    h("section", { class: "last" }, rings(),
      h("h2", { class: "title", "data-title": true }, "Send your first email"),
      h("p", { class: "lead" }, "Open an account with your fingerprint and get $50 in test dollars."),
      h("a", { class: "button big white", href: begin.href }, begin.text)),

    h("footer", {}, h("span", { class: "brand" }, icons.logo(), "Inbux"),
      h("p", { class: "small soft" }, "Test network only. The dollars here are not real money."),
      h("nav", { class: "row", "aria-label": "Footer" }, h("a", { href: "/practice" }, "Practice mode"), h("a", { href: "/recover" }, "Lost passkey"))));

  shown(() => void draw().catch(() => canvas.remove()));
  const draw = async () => {
    const scroll = { progress: 0 };
    // The words do not wait for the 3D graphics, and the page works without either.
    import("../motion.ts").then((m) => m.animate(node, page, scroll)).catch((e) => {
      console.error(e);
      node.querySelector(".hero")!.classList.remove("wait");
    });
    const { start } = await import("../scene.ts");
    await document.fonts.load("800 20px Onest");
    if (!page.aborted) start(canvas, page, still, scroll);
  };
  return node;
};
