import type { LibrarySourceFilter } from "./generation-source";
import { clampHistoryPageSize, DEFAULT_HISTORY_PAGE_SIZE } from "./user-settings";

export type LibraryMedia = "" | "image" | "video" | "audio";

export type LibraryPage = {
  page: number;
  pageSize: number;
  tag: string;
  media: LibraryMedia;
  /** Web app or API runs (#97). Empty is all. */
  source?: LibrarySourceFilter;
  /** With `source: "api"`, one token's runs. */
  token?: string;
};

const BATCH_KEY = `CASE WHEN batch_id IS NOT NULL AND TRIM(batch_id) != '' THEN batch_id ELSE 'legacy' || char(0) || created_at || char(0) || mode || char(0) || IFNULL(media_type, '') || char(0) || model || char(0) || IFNULL(prompt, '') END`;

/**
 * The source filter is written only when it is set, so the library still lists before
 * migrations/0036_generation_source.sql adds the columns.
 */
function sourceClause(query: LibraryPage): { sql: string; binds: unknown[] } {
  if (query.source === "web") return { sql: " AND source = 'web'", binds: [] };
  if (query.source !== "api") return { sql: "", binds: [] };
  if (query.token) return { sql: " AND source = 'api' AND api_token_id = ?", binds: [query.token] };
  return { sql: " AND source = 'api'", binds: [] };
}

function keyedAndMatched(query: LibraryPage, profileId?: string | null): string {
  const profile = profileId ? " AND profile_id = ?" : "";
  return `keyed AS (
    SELECT id, created_at, ${BATCH_KEY} AS batch_key
    FROM generations
    WHERE user_id = ?${profile}
      AND (? = '' OR media_type = ?)${sourceClause(query).sql}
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

export function parseLibraryPage(
  pageRaw: string | undefined,
  pageSizeRaw: string | undefined,
  tagRaw: string | undefined,
  mediaRaw?: string | undefined,
): LibraryPage {
  const pageSize = clampHistoryPageSize(pageSizeRaw ?? DEFAULT_HISTORY_PAGE_SIZE);
  const parsedPage = Number(pageRaw);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
  const tag = (tagRaw ?? "").trim().replace(/^#+/, "").slice(0, 32);
  return { page, pageSize, tag, media: parseLibraryMedia(mediaRaw) };
}

export function tagLikePattern(tag: string): string {
  const needle = tag.trim().replace(/^#+/, "").toLowerCase();
  return `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function matchBinds(userId: string, query: LibraryPage, profileId?: string | null): unknown[] {
  const profile = profileId ? [profileId] : [];
  return [
    userId,
    ...profile,
    query.media,
    query.media,
    ...sourceClause(query).binds,
    query.tag ? "1" : "",
    userId,
    tagLikePattern(query.tag),
  ];
}

export function libraryCountSql(
  userId: string,
  query: LibraryPage,
  profileId?: string | null,
): { sql: string; binds: unknown[] } {
  return {
    sql: `WITH ${keyedAndMatched(query, profileId)}
      SELECT COUNT(*) AS total FROM matched`,
    binds: matchBinds(userId, query, profileId),
  };
}

export function libraryListSql(
  userId: string,
  query: LibraryPage,
  profileId?: string | null,
): { sql: string; binds: unknown[] } {
  const offset = (query.page - 1) * query.pageSize;
  const profile = profileId ? " AND g.profile_id = ?" : "";
  const profileBind = profileId ? [profileId] : [];
  return {
    sql: `WITH ${keyedAndMatched(query, profileId)},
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
    binds: [...matchBinds(userId, query, profileId), query.pageSize, offset, userId, ...profileBind],
  };
}

export function userTagsSql(): string {
  return `SELECT DISTINCT tag FROM generation_tags WHERE user_id = ? ORDER BY tag COLLATE NOCASE`;
}
