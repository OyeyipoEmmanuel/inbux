/** The emails we send. Every value from outside is escaped. */
export interface Letter {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Message-ID of the email this answers. */
  replyTo?: string;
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
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function letter({ to, subject, title, lines, button, replyTo }: Parts): Letter {
  const small = "Inbux runs on Stellar's test network. No real money is used.";
  const text = [title, ...lines, button && `${button.text}: ${button.url}`, small].filter(Boolean).join("\n\n");
  const p = (s: string) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#33415f">${escape(s)}</p>`;
  const html = `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#dfe9f3;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<div style="max-width:460px;margin:0 auto;background:#fff;border-radius:16px;padding:32px">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#12213f">${escape(title)}</h1>
${lines.map(p).join("\n")}
${button ? `<a href="${escape(button.url)}" style="display:block;margin:24px 0 8px;padding:15px;border-radius:12px;background:#12213f;color:#fff;text-align:center;text-decoration:none;font-size:16px;font-weight:600">${escape(button.text)}</a>` : ""}
</div><p style="max-width:460px;margin:16px auto 0;font-size:13px;color:#4c5a78;text-align:center">${small}</p></body></html>`;
  return { to, subject, text, html, parts: { title, lines, ...(button && { button }) }, ...(replyTo && { replyTo }) };
}
