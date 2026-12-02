import { reservedGalleryHandle } from "../../worker/gallery-handle";
import { mentionToken, type MediaSlot } from "./api";

export type MentionItem = {
  name: string;
  kind: MediaSlot["kind"];
  role?: string;
  /** Project-owned reference number. Without it, position within the kind is the number. */
  number?: number;
};

/** 1-based number for an item: its project number, or its position among its kind. */
export function mentionNumber<T extends MentionItem>(items: readonly T[], item: T): number {
  if (item.number != null) return item.number;
  const ofKind = items.filter((entry) => entry.kind === item.kind);
  const index = ofKind.indexOf(item);
  return (index >= 0 ? index : 0) + 1;
}

/**
 * Numbers follow the order the files were added.
 * Marking one Background, Object, or Style does not move it, and a new file takes the next number.
 */
export function mentionOrdered<T extends MentionItem>(items: T[], _faceFirst: boolean): T[] {
  return items;
}

export type PromptMention = {
  start: number;
  end: number;
  token: string;
  kind: MediaSlot["kind"];
  index: number;
};

export type NamePromptMention = {
  start: number;
  end: number;
  token: string;
  handle: string;
  /** Null for @Handle. Empty string for a trailing dot with no label yet. */
  label: string | null;
};

export type PromptHighlightPart =
  | { type: "text"; value: string }
  | { type: "mention"; mention: PromptMention };

export type PromptPart =
  | { type: "text"; value: string }
  | { type: "mention"; mention: PromptMention }
  | { type: "name"; mention: NamePromptMention };

const MENTION_TOKEN_RE = /@(Image|Video|Audio)(\d+)/gi;
const NAME_MENTION_RE = /@([A-Za-z][A-Za-z0-9]*)(\.[A-Za-z0-9]*)?/g;

function kindFromToken(raw: string): MediaSlot["kind"] | null {
  const kind = raw.toLowerCase();
  switch (kind) {
    case "image":
    case "video":
    case "audio":
      return kind;
    default:
      return null;
  }
}

export function parsePromptMentions(text: string): PromptMention[] {
  const mentions: PromptMention[] = [];
  const pattern = new RegExp(MENTION_TOKEN_RE.source, "gi");
  for (const match of text.matchAll(pattern)) {
    const kind = kindFromToken(match[1] ?? "");
    const n = Number(match[2]);
    if (!kind || !Number.isInteger(n) || n < 1 || match.index == null) continue;
    mentions.push({
      start: match.index,
      end: match.index + match[0].length,
      token: match[0],
      kind,
      index: n - 1,
    });
  }
  return mentions;
}

function overlapsMention(start: number, end: number, mentions: readonly PromptMention[]): boolean {
  return mentions.some((mention) => start < mention.end && end > mention.start);
}

/** @Handle and @Handle.label. Numbered @Image1 tokens and reserved handles are left out. */
export function parseNameMentions(text: string): NamePromptMention[] {
  const numbered = parsePromptMentions(text);
  const mentions: NamePromptMention[] = [];
  const pattern = new RegExp(NAME_MENTION_RE.source, "g");
  for (const match of text.matchAll(pattern)) {
    if (match.index == null) continue;
    const handle = match[1] ?? "";
    if (!handle || reservedGalleryHandle(handle)) continue;
    const start = match.index;
    const end = start + match[0].length;
    const next = text[end];
    if (next && /[A-Za-z0-9.]/.test(next)) continue;
    if (overlapsMention(start, end, numbered)) continue;
    const dotted = match[2];
    const label = dotted == null ? null : dotted.slice(1);
    mentions.push({
      start,
      end,
      token: match[0],
      handle,
      label,
    });
  }
  return mentions;
}

export function promptParts(text: string): PromptPart[] {
  const numbered = parsePromptMentions(text).map((mention) => ({
    type: "mention" as const,
    mention,
    start: mention.start,
    end: mention.end,
  }));
  const names = parseNameMentions(text).map((mention) => ({
    type: "name" as const,
    mention,
    start: mention.start,
    end: mention.end,
  }));
  const marks = [...numbered, ...names].sort((a, b) => a.start - b.start || a.end - b.end);
  if (marks.length === 0) return text ? [{ type: "text", value: text }] : [];
  const parts: PromptPart[] = [];
  let cursor = 0;
  for (const mark of marks) {
    if (mark.start < cursor) continue;
    if (mark.start > cursor) parts.push({ type: "text", value: text.slice(cursor, mark.start) });
    if (mark.type === "mention") parts.push({ type: "mention", mention: mark.mention });
    else parts.push({ type: "name", mention: mark.mention });
    cursor = mark.end;
  }
  if (cursor < text.length) parts.push({ type: "text", value: text.slice(cursor) });
  return parts;
}

export function mentionAtOffset(text: string, offset: number): PromptMention | null {
  return (
    parsePromptMentions(text).find((mention) => offset >= mention.start && offset < mention.end) ??
    null
  );
}

export function promptHighlightParts(text: string): PromptHighlightPart[] {
  const mentions = parsePromptMentions(text);
  if (mentions.length === 0) return text ? [{ type: "text", value: text }] : [];
  const parts: PromptHighlightPart[] = [];
  let cursor = 0;
  for (const mention of mentions) {
    if (mention.start > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, mention.start) });
    }
    parts.push({ type: "mention", mention });
    cursor = mention.end;
  }
  if (cursor < text.length) parts.push({ type: "text", value: text.slice(cursor) });
  return parts;
}

export function cycleHotIndex(current: number | null, delta: number, length: number): number {
  if (length <= 0) return 0;
  const from = current ?? (delta > 0 ? -1 : 0);
  return (from + delta + length * 4) % length;
}

/**
 * Move from the row the picker is already showing.
 * A null index still paints the first option, so the next step must leave that row
 * — otherwise Arrow Down stays on the leading image and never reaches audio or video.
 */
export function stepMentionHot(current: number | null, delta: number, length: number): number {
  if (length <= 0) return 0;
  return cycleHotIndex(current ?? 0, delta, length);
}

export type MentionKeyAction =
  | { type: "move"; delta: number }
  | { type: "confirm" }
  | { type: "close" };

/** Keys while the mention picker is open. Tab moves; Enter confirms. */
export function mentionKeyAction(
  key: string,
  modifiers: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean } = {},
): MentionKeyAction | null {
  switch (key) {
    case "ArrowDown":
      return { type: "move", delta: 1 };
    case "ArrowUp":
      return { type: "move", delta: -1 };
    case "Tab":
      return { type: "move", delta: modifiers.shiftKey ? -1 : 1 };
    case "Enter":
      if (modifiers.metaKey || modifiers.ctrlKey) return null;
      return { type: "confirm" };
    case "Escape":
      return { type: "close" };
    default:
      return null;
  }
}

const MENTION_PREVIEW_GAP = 6;
const MENTION_PREVIEW_MARGIN = 8;

/**
 * Put the mention preview just under the token, left-aligned with it.
 * When that would run off the bottom of the viewport, sit it just above the token.
 */
export function placeMentionPreview(
  anchor: { left: number; top: number; bottom: number },
  preview: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const margin = MENTION_PREVIEW_MARGIN;
  const gap = MENTION_PREVIEW_GAP;
  const width = Math.max(0, preview.width);
  const height = Math.max(0, preview.height);
  let left = anchor.left;
  const maxLeft = Math.max(margin, viewport.width - margin - width);
  if (left > maxLeft) left = maxLeft;
  if (left < margin) left = margin;
  const below = anchor.bottom + gap;
  const fitsBelow = below + height <= viewport.height - margin;
  const top = fitsBelow ? below : Math.max(margin, anchor.top - gap - height);
  return { left: Math.round(left), top: Math.round(top) };
}

export function attachmentForMention<T extends MentionItem>(
  attachments: T[],
  mention: Pick<PromptMention, "kind" | "index">,
): T | null {
  const ofKind = attachments.filter((item) => item.kind === mention.kind);
  if (ofKind.some((item) => item.number != null)) {
    return ofKind.find((item) => item.number === mention.index + 1) ?? null;
  }
  return ofKind[mention.index] ?? null;
}

function itemByNumber<T extends MentionItem>(pool: readonly T[], n: number): T | undefined {
  if (pool.some((item) => item.number != null)) return pool.find((item) => item.number === n);
  return pool[n - 1];
}

export function mentionAtCaret(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = before.match(/@([A-Za-z0-9]*(?:\.[A-Za-z0-9]*)?)$/);
  if (!match) return null;
  return { start: caret - match[0].length, query: (match[1] ?? "").toLowerCase() };
}

function kindFromQueryPrefix(raw: string | undefined): MediaSlot["kind"] | null {
  if (!raw) return null;
  switch (raw) {
    case "image":
    case "img":
      return "image";
    case "video":
    case "vid":
      return "video";
    case "audio":
    case "aud":
      return "audio";
    default:
      return null;
  }
}

export function filterMentionItems<T extends MentionItem>(query: string, items: T[]): T[] {
  const q = query.toLowerCase();
  if (!q) return items;
  const numbered = q.match(/^(image|img|video|vid|audio|aud)?(\d+)$/);
  if (numbered) {
    const n = Number(numbered[2]);
    const kind = kindFromQueryPrefix(numbered[1]);
    const pool = kind ? items.filter((item) => item.kind === kind) : null;
    if (pool) {
      const hit = itemByNumber(pool, n);
      return hit ? [hit] : [];
    }
    const hits: T[] = [];
    for (const fallback of ["image", "video", "audio"] as const) {
      const ofKind = items.filter((item) => item.kind === fallback);
      const hit = itemByNumber(ofKind, n);
      if (hit) hits.push(hit);
    }
    return hits;
  }
  if ("image".startsWith(q) || q.startsWith("im")) {
    return items.filter((item) => item.kind === "image");
  }
  if ("video".startsWith(q) || q.startsWith("vid")) {
    return items.filter((item) => item.kind === "video");
  }
  if ("audio".startsWith(q) || q.startsWith("aud")) {
    return items.filter((item) => item.kind === "audio");
  }
  return items.filter(
    (item) => item.kind.includes(q) || item.name.toLowerCase().includes(q),
  );
}

export function tokenForItem<T extends MentionItem>(attachments: T[], item: T, index: number): string {
  if (item.number != null) return mentionToken(item.kind, item.number - 1);
  const ofKind = attachments.filter((entry) => entry.kind === item.kind);
  const kindIndex = ofKind.findIndex((entry) => entry === item);
  return mentionToken(item.kind, kindIndex >= 0 ? kindIndex : index);
}

/** True when `token` is already a mention, so `@Image1` does not match inside `@Image10`. */
export function promptContainsToken(text: string, token: string): boolean {
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?![A-Za-z0-9.])`).test(text);
}

/**
 * Insert attach tokens at the caret. `caret === null` means the prompt is not
 * focused, so the tokens go at the end. Existing whitespace stays; a separating
 * space is added only where the mention would otherwise stick to a word.
 * The returned caret sits just after the new mention, not at the end of the prompt.
 */
export function insertAttachMentions(
  text: string,
  caret: number | null,
  tokens: string[],
): { next: string; caret: number } {
  const at = caret == null ? text.length : Math.max(0, Math.min(caret, text.length));
  let next = text;
  let cursor = at;
  let inserted = false;
  for (const token of tokens) {
    if (!token || promptContainsToken(next, token)) continue;
    const placed = placeAttachToken(next, cursor, token);
    next = placed.next;
    cursor = placed.caret;
    inserted = true;
  }
  if (!inserted) return { next: text, caret: at };
  return { next, caret: cursor };
}

/** Insert one mention at the caret even when that token is already in the prompt. */
export function insertPlainMention(
  text: string,
  caret: number | null,
  token: string,
): { next: string; caret: number } {
  const at = caret == null ? text.length : Math.max(0, Math.min(caret, text.length));
  return placeAttachToken(text, at, token);
}

function placeAttachToken(
  text: string,
  at: number,
  token: string,
): { next: string; caret: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before.length > 0 && !/\s$/.test(before) ? " " : "";
  const boundary = after[0];
  if (boundary == null) {
    const inserted = `${lead}${token} `;
    return { next: `${before}${inserted}`, caret: before.length + inserted.length };
  }
  if (boundary === " " || boundary === "\t") {
    const inserted = `${lead}${token}`;
    return {
      next: `${before}${inserted}${after}`,
      caret: before.length + inserted.length + 1,
    };
  }
  if (boundary === "\n" || boundary === "\r") {
    const inserted = `${lead}${token} `;
    return {
      next: `${before}${inserted}${after}`,
      caret: before.length + inserted.length,
    };
  }
  const inserted = `${lead}${token} `;
  return {
    next: `${before}${inserted}${after}`,
    caret: before.length + inserted.length,
  };
}

export function insertMentionToken(
  text: string,
  caret: number,
  token: string,
): { next: string; caret: number } | null {
  const mention = mentionAtCaret(text, caret);
  if (!mention) return null;
  const after = text.slice(caret);
  // A space closes the @ query. Reuse a space or tab that is already there so
  // newlines and later lines stay put; otherwise insert one space.
  const existingSpace = /^[ \t]/.test(after);
  const inserted = existingSpace ? token : `${token} `;
  const next = `${text.slice(0, mention.start)}${inserted}${after}`;
  return { next, caret: mention.start + inserted.length + (existingSpace ? 1 : 0) };
}

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= items.length ||
    to >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (!item) return items;
  next.splice(to, 0, item);
  return next;
}

export function indexAfterInsertBefore(from: number, insertBefore: number): number {
  if (insertBefore === from || insertBefore === from + 1) return from;
  return from < insertBefore ? insertBefore - 1 : insertBefore;
}

function mentionNumberStart(mention: PromptMention): number {
  const digits = mention.token.match(/\d+$/);
  return digits ? mention.end - digits[0].length : mention.end;
}

export function deleteMentionToken(
  text: string,
  caret: number,
  direction: "backward" | "forward",
): { next: string; caret: number } | null {
  const names = parseNameMentions(text);
  const name =
    direction === "backward"
      ? (names.find((item) => caret > item.start && caret <= item.end) ??
        (text[caret - 1] === " " ? names.find((item) => item.end === caret - 1) : undefined))
      : names.find((item) => caret >= item.start && caret < item.end);
  if (name) {
    let end = name.end;
    if (text[end] === " ") end += 1;
    return { next: `${text.slice(0, name.start)}${text.slice(end)}`, caret: name.start };
  }
  const mentions = parsePromptMentions(text);
  const mention =
    direction === "backward"
      ? (mentions.find((item) => caret > item.start && caret <= item.end) ??
        (text[caret - 1] === " "
          ? mentions.find((item) => item.end === caret - 1)
          : undefined))
      : mentions.find((item) => caret >= item.start && caret < item.end);
  if (!mention) return null;
  const deletingIndex = direction === "backward" ? caret - 1 : caret;
  if (deletingIndex >= mentionNumberStart(mention) && deletingIndex < mention.end) {
    return null;
  }
  let end = mention.end;
  if (text[end] === " ") end += 1;
  return {
    next: `${text.slice(0, mention.start)}${text.slice(end)}`,
    caret: mention.start,
  };
}

function mentionKey(kind: MediaSlot["kind"], n: number): string {
  return `${kind}:${n}`;
}

/**
 * Only a file the prompt cites is sent. `sent` keeps the files whose @Image1-style token appears
 * in any of the texts (any letter case); `held` are attached but not cited, so they stay on the
 * composer and out of the request. `exempt` files are sent without a mention: a start or end
 * frame, or a kind this model's prompt cannot cite.
 */
export function splitByMention<T extends MentionItem>(
  items: readonly T[],
  texts: readonly string[],
  exempt: (item: T) => boolean = () => false,
): { sent: T[]; held: T[] } {
  const cited = new Set<string>();
  for (const text of texts) {
    for (const mention of parsePromptMentions(text)) cited.add(mentionKey(mention.kind, mention.index + 1));
  }
  const sent: T[] = [];
  const held: T[] = [];
  for (const item of items) {
    if (exempt(item) || cited.has(mentionKey(item.kind, mentionNumber(items, item)))) sent.push(item);
    else held.push(item);
  }
  return { sent, held };
}

/**
 * A model numbers the files it receives by position. When a held file sat ahead of a sent one,
 * the sent file's number drops, so the prompt's tokens have to follow. Returns old → new numbers
 * by kind. Kinds with project-owned numbers are left as they are.
 */
export function sentRenumbering<T extends MentionItem>(
  items: readonly T[],
  sent: readonly T[],
): Map<string, number> {
  const moves = new Map<string, number>();
  for (const kind of ["image", "video", "audio"] as const) {
    const all = items.filter((item) => item.kind === kind);
    if (all.some((item) => item.number != null)) continue;
    const kept = sent.filter((item) => item.kind === kind);
    kept.forEach((item, index) => {
      const before = all.indexOf(item) + 1;
      if (before > 0 && before !== index + 1) moves.set(mentionKey(kind, before), index + 1);
    });
  }
  return moves;
}

/** Rewrite numbered mentions in one pass, so a swap of two numbers cannot collide. */
export function renumberMentions(text: string, moves: ReadonlyMap<string, number>): string {
  if (moves.size === 0 || !text) return text;
  let next = text;
  for (const mention of parsePromptMentions(text).reverse()) {
    const to = moves.get(mentionKey(mention.kind, mention.index + 1));
    if (to == null) continue;
    next = `${next.slice(0, mention.start)}${mentionToken(mention.kind, to - 1)}${next.slice(mention.end)}`;
  }
  return next;
}

/** "Audio 1 and Audio 2 are attached but not mentioned in the prompt, so they are not sent." */
export function heldNote<T extends MentionItem>(items: readonly T[], held: readonly T[]): string | null {
  if (held.length === 0) return null;
  const labels = held.map((item) => tokenForItem([...items], item, 0).replace(/^@([A-Za-z]+)(\d+)$/, "$1 $2"));
  const list =
    labels.length === 1
      ? labels[0]
      : labels.length === 2
        ? `${labels[0]} and ${labels[1]}`
        : `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
  const verb = labels.length === 1 ? "is" : "are";
  const pronoun = labels.length === 1 ? "it is" : "they are";
  return `${list} ${verb} attached but not mentioned in the prompt, so ${pronoun} not sent.`;
}
