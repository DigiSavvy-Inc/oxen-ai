/**
 * A small Markdown reader for chat replies. It never parses HTML: every run of text is
 * returned as text, and React renders those strings as text nodes. A raw `<script>` stays
 * visible characters. Links are only http, https, or mailto.
 */

export type ChatInline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "bold"; inlines: ChatInline[] }
  | { type: "link"; text: string; href: string };

export type ChatBlock =
  | { type: "heading"; level: 1 | 2 | 3; inlines: ChatInline[] }
  | { type: "paragraph"; inlines: ChatInline[] }
  | { type: "list"; ordered: boolean; items: ChatInline[][] }
  | { type: "code"; text: string };

function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href || href.length > 2000 || /[\s<>"]/.test(href)) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return null;
  return url.href;
}

function parseInlines(source: string, allowBold: boolean): ChatInline[] {
  const out: ChatInline[] = [];
  let buffer = "";
  let index = 0;

  function flush() {
    if (!buffer) return;
    out.push({ type: "text", text: buffer });
    buffer = "";
  }

  while (index < source.length) {
    if (source[index] === "`") {
      const end = source.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        out.push({ type: "code", text: source.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }

    if (allowBold && (source.startsWith("**", index) || source.startsWith("__", index))) {
      const marker = source.slice(index, index + 2);
      const end = source.indexOf(marker, index + 2);
      if (end > index + 2) {
        flush();
        out.push({ type: "bold", inlines: parseInlines(source.slice(index + 2, end), false) });
        index = end + 2;
        continue;
      }
    }

    if (source[index] === "[") {
      const close = source.indexOf("]", index + 1);
      if (close > index + 1 && source[close + 1] === "(") {
        const end = source.indexOf(")", close + 2);
        if (end > close + 2) {
          const href = safeHref(source.slice(close + 2, end));
          const label = source.slice(index + 1, close);
          if (href && label.trim()) {
            flush();
            out.push({ type: "link", text: label, href });
            index = end + 1;
            continue;
          }
        }
      }
    }

    buffer += source[index];
    index += 1;
  }

  flush();
  return out;
}

function isBlockStart(line: string): boolean {
  return (
    line.startsWith("```") ||
    /^#{1,3}\s+\S/.test(line) ||
    /^[-*]\s+\S/.test(line) ||
    /^\d+\.\s+\S/.test(line)
  );
}

export function parseChatMarkdown(source: string): ChatBlock[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ChatBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    if (line.startsWith("```")) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").startsWith("```")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading?.[1] && heading[2]) {
      const level = heading[1].length;
      if (level === 1 || level === 2 || level === 3) {
        blocks.push({ type: "heading", level, inlines: parseInlines(heading[2].trim(), true) });
        index += 1;
        continue;
      }
    }

    if (/^[-*]\s+\S/.test(line) || /^\d+\.\s+\S/.test(line)) {
      const ordered = /^\d+\.\s+\S/.test(line);
      const items: ChatInline[][] = [];
      while (index < lines.length) {
        const item = lines[index] ?? "";
        const match = ordered ? /^(\d+)\.\s+(\S.*)$/.exec(item) : /^[-*]\s+(\S.*)$/.exec(item);
        if (!match) break;
        const body = ordered ? match[2] : match[1];
        if (!body) break;
        items.push(parseInlines(body, true));
        index += 1;
      }
      if (items.length > 0) blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length) {
      const next = lines[index] ?? "";
      if (next.trim() === "" || isBlockStart(next)) break;
      paragraph.push(next);
      index += 1;
    }
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", inlines: parseInlines(paragraph.join("\n"), true) });
    }
  }

  return blocks;
}
