/** Reads what a person typed in an email: its first plain text part, without what it quotes. */
interface Part {
  type: string;
  encoding: string;
  boundary: string | undefined;
  charset: string;
  body: string;
}

function split(text: string): Part {
  const gap = /\r?\n\r?\n/.exec(text);
  // A part may have no headers: then it starts with the empty line.
  const start = /^\r?\n/.exec(text);
  const head = start ? "" : (gap ? text.slice(0, gap.index) : text).replace(/\r?\n[ \t]+/g, " ");
  const header = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, "im").exec(head)?.[1]?.trim() ?? "";
  const type = header("content-type") || "text/plain";
  return {
    type: type.split(";")[0]!.trim().toLowerCase(),
    encoding: header("content-transfer-encoding").toLowerCase(),
    boundary: /boundary="?([^";]+)"?/i.exec(type)?.[1],
    charset: /charset="?([^";]+)"?/i.exec(type)?.[1] ?? "utf-8",
    body: start ? text.slice(start[0].length) : gap ? text.slice(gap.index + gap[0].length) : "",
  };
}

function plain(text: string, depth = 0): string | undefined {
  const part = split(text);
  if (part.type.startsWith("multipart/") && part.boundary && depth < 5) {
    // What comes before the first boundary is for old mail programs.
    for (const inner of part.body.split(`--${part.boundary}`).slice(1)) {
      if (inner.startsWith("--")) break;
      const found = plain(inner.replace(/^[ \t]*\r?\n/, ""), depth + 1);
      if (found !== undefined) return found;
    }
    return;
  }
  if (part.type !== "text/plain") return;
  const bytes =
    part.encoding === "base64" ? Buffer.from(part.body, "base64")
    : part.encoding === "quoted-printable"
      ? Buffer.from(part.body.replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1")
      : Buffer.from(part.body, "latin1");
  try {
    return new TextDecoder(part.charset).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/** The person's own lines, trimmed, without empty and quoted ones. */
export const typed = (raw: Buffer): string[] =>
  (plain(raw.toString("latin1")) ?? "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith(">"));

/** "Done", alone or at the start of a line: the work is finished. */
export const saysDone = (lines: string[]) => lines.some((l) => /^done\b/i.test(l));
