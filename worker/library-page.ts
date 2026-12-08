import { DEFAULT_PROVIDER, PROVIDER_IDS, acceptProviderId, rowProviderId } from "./providers/types";
import { clampHistoryPageSize, DEFAULT_HISTORY_PAGE_SIZE } from "./user-settings";

export type LibraryMedia = "" | "image" | "video" | "audio";

/** One model the user has already run, with the provider that ran it. */
export type LibraryFacetModel = {
  provider: string;
  id: string;
};

export type LibraryPage = {
  page: number;
  pageSize: number;
  tag: string;
  media: LibraryMedia;
  /** Empty means every provider. */
  provider: string;
  /** Empty means every model. The value is the stored model id. */
  model: string;
};

const MODEL_MAX = 200;

const BATCH_KEY = `CASE WHEN batch_id IS NOT NULL AND TRIM(batch_id) != '' THEN batch_id ELSE 'legacy' || char(0) || created_at || char(0) || mode || char(0) || IFNULL(media_type, '') || char(0) || model || char(0) || IFNULL(prompt, '') END`;

/**
 * The provider stored on a row, read the same way as `rowProviderId`: null, blank, and unknown
 * values are Oxen. Rows from before migration 0035 have no provider column; callers pass
 * `providerColumn: false` and skip this expression.
 */
function storedProviderSql(): string {
  const known = PROVIDER_IDS.map((id) => `'${id}'`).join(", ");
  return `CASE WHEN provider IN (${known}) THEN provider ELSE '${DEFAULT_PROVIDER}' END`;
}

function keyedAndMatched(
  query: LibraryPage,
  profileId: string | null | undefined,
  providerColumn: boolean,
): string {
  const profile = profileId ? " AND profile_id = ?" : "";
  // A non-Oxen filter on a database that has no provider column matches nothing: every row is Oxen.
  const provider = providerColumn
    ? `AND (? = '' OR ${storedProviderSql()} = ?)`
    : query.provider && query.provider !== DEFAULT_PROVIDER
      ? "AND 1 = 0"
      : "";
  return `keyed AS (
    SELECT id, created_at, ${BATCH_KEY} AS batch_key
    FROM generations
    WHERE user_id = ?${profile}
      AND (? = '' OR media_type = ?)
      ${provider}
      AND (? = '' OR model = ?)
  ),
  matched AS (
    SELECT k.batch_key AS batch_key, MAX(k.created_at) AS newest
    FROM keyed k
    WHERE ? = '' OR EXISTS (
      SELECT 1 FROM generation_tags t
      WHERE t.generation_id = k.id
        AND t.user_id = ?
        AND LOWER(t.tag) LIKE ? ESCAPE '\\'
    )
    GROUP BY k.batch_key
  )`;
}

export function parseLibraryMedia(raw: string | undefined): LibraryMedia {
  if (raw === "image" || raw === "video" || raw === "audio") return raw;
  return "";
}

/** A known provider id, or empty for every provider. Anything else is every provider. */
export function parseLibraryProvider(raw: string | undefined): string {
  return acceptProviderId(raw) ?? "";
}

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

/** The stored model id, or empty for every model. Over-long or control-character values are ignored. */
export function parseLibraryModel(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value || value.length > MODEL_MAX || hasControlChar(value)) return "";
  return value;
}

export function parseLibraryPage(
  pageRaw: string | undefined,
  pageSizeRaw: string | undefined,
  tagRaw: string | undefined,
  mediaRaw?: string | undefined,
  providerRaw?: string | undefined,
  modelRaw?: string | undefined,
): LibraryPage {
  const pageSize = clampHistoryPageSize(pageSizeRaw ?? DEFAULT_HISTORY_PAGE_SIZE);
  const parsedPage = Number(pageRaw);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
  const tag = (tagRaw ?? "").trim().replace(/^#+/, "").slice(0, 32);
  return {
    page,
    pageSize,
    tag,
    media: parseLibraryMedia(mediaRaw),
    provider: parseLibraryProvider(providerRaw),
    model: parseLibraryModel(modelRaw),
  };
}

export function tagLikePattern(tag: string): string {
  const needle = tag.trim().replace(/^#+/, "").toLowerCase();
  return `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function matchBinds(
  userId: string,
  query: LibraryPage,
  profileId: string | null | undefined,
  providerColumn: boolean,
): unknown[] {
  const profile = profileId ? [profileId] : [];
  const provider =
    providerColumn ? [query.provider, query.provider] : [];
  return [
    userId,
    ...profile,
    query.media,
    query.media,
    ...provider,
    query.model,
    query.model,
    query.tag ? "1" : "",
    userId,
    tagLikePattern(query.tag),
  ];
}

export function libraryCountSql(
  userId: string,
  query: LibraryPage,
  profileId?: string | null,
  providerColumn = true,
): { sql: string; binds: unknown[] } {
  return {
    sql: `WITH ${keyedAndMatched(query, profileId, providerColumn)}
      SELECT COUNT(*) AS total FROM matched`,
    binds: matchBinds(userId, query, profileId, providerColumn),
  };
}

export function libraryListSql(
  userId: string,
  query: LibraryPage,
  profileId?: string | null,
  providerColumn = true,
): { sql: string; binds: unknown[] } {
  const offset = (query.page - 1) * query.pageSize;
  const profile = profileId ? " AND g.profile_id = ?" : "";
  const profileBind = profileId ? [profileId] : [];
  return {
    sql: `WITH ${keyedAndMatched(query, profileId, providerColumn)},
      paged AS (
        SELECT batch_key FROM matched
        ORDER BY newest DESC, batch_key DESC
        LIMIT ? OFFSET ?
      )
      SELECT g.*
      FROM generations g
      JOIN keyed k ON k.id = g.id
      JOIN paged p ON p.batch_key = k.batch_key
      WHERE g.user_id = ?${profile}
      ORDER BY g.created_at DESC, g.id DESC`,
    binds: [...matchBinds(userId, query, profileId, providerColumn), query.pageSize, offset, userId, ...profileBind],
  };
}

/**
 * Distinct provider and model pairs already stored for this user. Not the live catalog.
 * Without the provider column every row is reported as Oxen.
 */
export function libraryFacetsSql(
  userId: string,
  profileId?: string | null,
  providerColumn = true,
): { sql: string; binds: unknown[] } {
  const profile = profileId ? " AND profile_id = ?" : "";
  const provider = providerColumn ? storedProviderSql() : `'${DEFAULT_PROVIDER}'`;
  return {
    sql: `SELECT ${provider} AS provider, model
      FROM generations
      WHERE user_id = ?${profile}
        AND TRIM(IFNULL(model, '')) != ''
      GROUP BY 1, model
      ORDER BY 1 COLLATE NOCASE, model COLLATE NOCASE`,
    binds: profileId ? [userId, profileId] : [userId],
  };
}

/** Turns facet rows into the provider list and the model list. Unknown providers count as Oxen. */
export function libraryFacetsFromRows(
  rows: readonly { provider?: string | null; model?: string | null }[],
): { providers: string[]; models: LibraryFacetModel[] } {
  const models: LibraryFacetModel[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = typeof row.model === "string" ? row.model.trim() : "";
    if (!id) continue;
    const provider = rowProviderId(row);
    const key = `${provider}\0${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    models.push({ provider, id });
  }
  models.sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
  const providers: string[] = [];
  for (const item of models) {
    if (!providers.includes(item.provider)) providers.push(item.provider);
  }
  return { providers, models };
}

export function userTagsSql(): string {
  return `SELECT DISTINCT tag FROM generation_tags WHERE user_id = ? ORDER BY tag COLLATE NOCASE`;
}
