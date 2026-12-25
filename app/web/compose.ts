/** Prepares an email for the person to send: in Gmail, or in the practice mailbox. */
import { practice } from "./api.ts";
import { draft } from "./mailbox.ts";

export function compose(address: string, subject: string, from?: string) {
  if (practice()) return draft(subject);
  const query = new URLSearchParams({ view: "cm", fs: "1", to: address, su: subject, ...(from && { authuser: from }) });
  window.open(`https://mail.google.com/mail/?${query}`, "_blank", "noopener");
}
