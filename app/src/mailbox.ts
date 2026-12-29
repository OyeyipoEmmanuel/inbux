/** A normal mailbox: reads new mail over IMAP and sends answers over SMTP. */
import { ImapFlow } from "imapflow";
import { createTransport } from "nodemailer";
import type { Letter } from "./letters.ts";

export interface MailSettings {
  user: string;
  pass: string;
  imap: string;
  smtp: string;
  /** The address people write to. */
  address: string;
}

export function mailSettings(env = process.env): MailSettings | undefined {
  const { MAIL_USER: user, MAIL_PASS: pass, MAIL_IMAP: imap, MAIL_SMTP: smtp, MAIL_ADDRESS: address } = env;
  if (!user || !pass || !imap || !smtp) return;
  return { user, pass, imap, smtp, address: address || user };
}

export function sender({ user, pass, smtp, address }: MailSettings) {
  const transport = createTransport({ host: smtp, port: 465, secure: true, auth: { user, pass }, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 });
  return ({ to, subject, text, html, replyTo, copyTo }: Letter) =>
    transport.sendMail({
      from: { name: "Inbux", address },
      to: { name: "", address: to },
      subject, text, ...(html && { html }),
      ...(copyTo && { replyTo: [address, copyTo] }),
      ...(replyTo && { inReplyTo: replyTo, references: replyTo }),
      headers: { "Auto-Submitted": replyTo ? "auto-replied" : "auto-generated" },
    });
}

const TRIES = 3;
/** Enough of an email for its headers and text. */
const START = 256 * 1024;

/** Resolves when `over` says so, looking every two seconds, or after twenty. */
export const lull = (over: () => boolean, step = 2000) =>
  new Promise<void>((resolve) => {
    let n = 0;
    const timer = setInterval(() => {
      if (++n < 10 && !over()) return;
      clearInterval(timer);
      resolve();
    }, step);
  });

/**
 * Hands every unread email to `receive`, forever. Reconnects when the line drops.
 * Gmail can be slow to announce new mail, so while `hurry` holds we keep asking.
 */
export async function watch(settings: MailSettings, receive: (raw: Buffer) => Promise<unknown>, hurry: () => boolean) {
  /** Emails that failed on our side, so that one we can never read does not hold up the rest. */
  const failed = new Map<number, number>();
  for (let wait = 1; ; wait = Math.min(wait * 2, 60)) {
    const client = new ImapFlow({
      host: settings.imap, port: 993, secure: true, logger: false,
      auth: { user: settings.user, pass: settings.pass },
    });
    client.on("error", () => {});
    try {
      await client.connect();
      await client.mailboxOpen("INBOX");
      console.log("mailbox connected");
      let arrived = true;
      let wake = () => {};
      client.on("exists", () => {
        arrived = true;
        wake();
      });
      while (client.usable) {
        while (arrived) {
          arrived = false;
          const unread = (await client.search({ seen: false }, { uid: true })) || [];
          for (const uid of unread) {
            let mail = await client.fetchOne(uid, { size: true, source: { maxLength: START } }, { uid: true });
            // A reply may bring the work itself. Its text counts only if all of it is what Gmail signed.
            if (mail && mail.size! > START && /^references:/im.test(mail.source!.subarray(0, 32 * 1024).toString("latin1"))) {
              mail = await client.fetchOne(uid, { source: true }, { uid: true });
            }
            try {
              if (mail && mail.source) await receive(mail.source);
              failed.delete(uid);
            } catch (e) {
              const tries = (failed.get(uid) ?? 0) + 1;
              failed.set(uid, tries);
              if (tries < TRIES) throw e;
              console.error("gave up on an email:", (e as Error).message);
              failed.delete(uid);
            }
            await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
          }
        }
        wait = 1;
        // Idling makes the mailbox tell us about new mail, but does not itself return then.
        // Looks again after a while anyway.
        let woken = false;
        await Promise.race([client.idle(), new Promise<void>((r) => (wake = r)), lull(() => woken || hurry())]);
        woken = true;
        arrived = true;
      }
    } catch (e) {
      console.error("mailbox:", (e as Error).message);
    }
    client.close();
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}
