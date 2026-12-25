import { link, practice } from "../api.ts";
import type { Page } from "../app.ts";
import { envelope, h } from "../ui.ts";
import { signInButton } from "./open.ts";

export const home: Page = ({ config }) => {
  const example = envelope({ from: "maria@gmail.com", to: "joanne@gmail.com", amount: "$20" });
  if (practice()) {
    return h("div", { class: "stack narrow" },
      h("h1", {}, "Try Inbux without your own email"),
      h("p", {}, "The mailbox on this page stands in for Gmail. Your fingerprint, the private proof and Stellar's test network are real."),
      h("div", { class: "row" }, h("a", { class: "button", href: link("/open") }, "Open a practice account"), signInButton()),
      example);
  }
  return h("div", {},
    h("section", { class: "hero" },
      h("div", { class: "stack" },
        h("h1", {}, "Your email is now your money account"),
        h("p", {}, "Send digital dollars from your own Gmail to any Gmail address. They need no app and no wallet."),
        config.open
          ? h("div", { class: "row" }, h("a", { class: "button", href: "/open" }, "Open my account"), signInButton())
          : h("div", { class: "row" }, h("a", { class: "button", href: "/practice" }, "Try practice mode")),
        config.open
          ? h("p", { class: "small soft" }, "Rather not use your email? ", h("a", { href: "/practice" }, "Try practice mode"))
          : h("p", { class: "small soft" }, "This server is not connected to a real mailbox yet.")),
      example),
    h("ol", { class: "steps" },
      h("li", {}, h("h2", {}, "Send an email"), h("p", { class: "soft" }, `Write to ${config.address} with the subject “Send 20 USDC to joanne@gmail.com”.`)),
      h("li", {}, h("h2", {}, "Approve it"), h("p", { class: "soft" }, "Tap the link in our reply and use your fingerprint or face. Nothing moves before that.")),
      h("li", {}, h("h2", {}, "The money arrives"), h("p", { class: "soft" }, "A Stellar contract checks Gmail’s signature and your passkey, then moves the money. Your email address stays private."))));
};
