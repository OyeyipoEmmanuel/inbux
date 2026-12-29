/** The emails we send. Every value from outside is escaped. */
export interface Letter {
  to: string;
  subject: string;
  text: string;
  /** Left out of emails to people who did not write to us. */
  html?: string;
  /** Message-ID of the email this answers. */
  replyTo?: string;
  /** Who else gets the answer when the reader presses Reply. */
  copyTo?: string;
  /** The same content in pieces, for the practice mailbox. */
  parts: { title: string; lines: string[]; button?: { text: string; url: string } };
}
interface Parts {
  to: string;
  subject: string;
  title: string;
  lines: string[];
  button?: { text: string; url: string };
  replyTo?: string;
  copyTo?: string;
  /** Words only. To a spam filter, a styled button from a stranger looks like a scam. */
  plain?: boolean;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function letter({ to, subject, title, lines, button, replyTo, copyTo, plain }: Parts): Letter {
  const small = "Inbux runs on Stellar's test network. No real money is used.";
  const text = [title, ...lines, button && `${button.text}: ${button.url}`, small].filter(Boolean).join("\n\n");
  const p = (s: string) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#4b5260">${escape(s)}</p>`;
  const html = `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f6f7f8;font-family:'Instrument Sans',-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<p style="max-width:460px;margin:0 auto 16px;font-size:17px;font-weight:600;color:#0b0d12">Inbux</p>
<div style="max-width:396px;margin:0 auto;background:#fff;border:1px solid #e6e8ec;border-radius:20px;padding:32px">
<h1 style="margin:0 0 16px;font-size:25px;line-height:1.2;font-weight:600;letter-spacing:-0.02em;color:#0b0d12">${escape(title)}</h1>
${lines.map(p).join("\n")}
${button ? `<a href="${escape(button.url)}" style="display:block;margin:24px 0 8px;padding:15px;border-radius:99px;background:#0b0d12;color:#fff;text-align:center;text-decoration:none;font-size:16px;font-weight:600">${escape(button.text)}</a>` : ""}
</div><p style="max-width:460px;margin:16px auto 0;font-size:13px;color:#5d6470;text-align:center">${small}</p></body></html>`;
  return { to, subject, text, ...(!plain && { html }), parts: { title, lines, ...(button && { button }) }, ...(replyTo && { replyTo }), ...(copyTo && { copyTo }) };
}
