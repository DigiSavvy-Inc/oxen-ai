/**
 * Where a generation came from (#97): the web app or an API token. The Worker decides it from how
 * the request signed in. A `source` field in the body is never read. Rows from before
 * migrations/0036_generation_source.sql are web runs.
 *
 * This module has no bindings so the client can share the types. D1 reads and writes are in
 * worker/generation-source-store.ts.
 */

export type GenerationSource = "web" | "api";

export type GenerationOrigin =
  | { source: "web" }
  | { source: "api"; tokenId: string; tokenName: string; note: string | null };

export type GenerationSourceJson = {
  source: GenerationSource;
  /** The token that made an API run. Null on web runs. */
  sourceTokenId: string | null;
  /** The token's name when the run was made. Null on web runs. */
  sourceTokenName: string | null;
  /** What the agent said the run was for. Null on web runs and when none was sent. */
  clientNote: string | null;
};

export const CLIENT_NOTE_MAX = 120;

export type SourceRow = {
  source?: string | null;
  api_token_id?: string | null;
  api_token_name?: string | null;
  client_note?: string | null;
};

/** Control characters (newlines, tabs, escapes) become spaces, so a note stays one plain line. */
function plainLine(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? " " : char;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * A token request's `client_note`: plain text on one line, trimmed, at most 120 characters.
 * Missing or blank is null. Anything that is not text, or is longer, is an error message.
 */
export function acceptClientNote(raw: unknown): { note: string | null } | { error: string } {
  if (raw === undefined || raw === null) return { note: null };
  if (typeof raw !== "string") return { error: "client_note must be text" };
  const note = plainLine(raw);
  if (!note) return { note: null };
  if ([...note].length > CLIENT_NOTE_MAX) {
    return { error: `client_note is ${CLIENT_NOTE_MAX} characters at most` };
  }
  return { note };
}

/** A cookie request is a web run, whatever its body says; a token request is an API run. */
export function generationOrigin(
  token: { id: string; name: string } | undefined,
  note: string | null,
): GenerationOrigin {
  if (!token) return { source: "web" };
  return { source: "api", tokenId: token.id, tokenName: token.name, note };
}

const WEB: GenerationSourceJson = { source: "web", sourceTokenId: null, sourceTokenName: null, clientNote: null };

export function originJson(origin: GenerationOrigin): GenerationSourceJson {
  if (origin.source === "web") return { ...WEB };
  return {
    source: "api",
    sourceTokenId: origin.tokenId,
    sourceTokenName: origin.tokenName,
    clientNote: origin.note,
  };
}

export function rowSourceJson(row: SourceRow): GenerationSourceJson {
  if (row.source !== "api") return { ...WEB };
  return {
    source: "api",
    sourceTokenId: row.api_token_id ?? null,
    sourceTokenName: row.api_token_name ?? null,
    clientNote: row.client_note ?? null,
  };
}

export type LibrarySourceFilter = "" | GenerationSource;

export function parseLibrarySource(raw: string | undefined): LibrarySourceFilter {
  return raw === "web" || raw === "api" ? raw : "";
}

/** A token id to filter API runs by. Only read with the API filter. */
export function parseLibraryToken(raw: string | undefined, source: LibrarySourceFilter): string {
  if (source !== "api") return "";
  return (raw ?? "").trim().slice(0, 64);
}

export type SourceTokenJson = { id: string; name: string };
