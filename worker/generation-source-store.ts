import type { GenerationOrigin, SourceTokenJson } from "./generation-source";

/**
 * Reads and writes for a generation's origin (#97). Migration 0036 must be applied before this code
 * is deployed: generate refuses to queue anything until the columns exist, so no run is stored
 * without its source. Reads still treat a row without the columns as a web run.
 */

export function isMissingSourceColumn(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /no such column/i.test(message);
}

export const SOURCE_SCHEMA_MISSING =
  "Studio's database is missing the generation source columns (migration 0036). Nothing was queued.";

let sourceSchemaReady = false;

/**
 * Resolves only when the source columns exist. Generate calls it before quoting, queueing, or
 * inserting, so a missing migration fails the request before anything is sent or paid. Once the
 * columns are seen, this isolate stops asking.
 */
export async function generationSourceSchemaReady(db: D1Database): Promise<boolean> {
  if (sourceSchemaReady) return true;
  try {
    await db.prepare(`SELECT source, api_token_id, api_token_name, client_note FROM generations LIMIT 0`).bind().first();
  } catch (err) {
    if (isMissingSourceColumn(err)) return false;
    throw err;
  }
  sourceSchemaReady = true;
  return true;
}

/** Test hook: forget that the columns were seen. */
export function resetGenerationSourceSchemaCheck(): void {
  sourceSchemaReady = false;
}

/**
 * The origin's columns for a generations INSERT, so each row is created with its source in the
 * same statement. There is no later stamp that could fail after a job is queued.
 */
export const SOURCE_INSERT_COLUMNS = ", source, api_token_id, api_token_name, client_note";
export const SOURCE_INSERT_PLACEHOLDERS = ", ?, ?, ?, ?";

export function sourceInsertValues(origin: GenerationOrigin): [string, string | null, string | null, string | null] {
  return origin.source === "api"
    ? ["api", origin.tokenId, origin.tokenName, origin.note]
    : ["web", null, null, null];
}

/**
 * The tokens that made runs on this profile, newest run first, named as on their latest run. The
 * library's token choice lists these, so a revoked token's runs can still be found.
 */
export async function listSourceTokens(
  db: D1Database,
  userId: string,
  profileId: string | null,
): Promise<SourceTokenJson[]> {
  const profile = profileId ? " AND profile_id = ?" : "";
  try {
    const { results } = await db
      .prepare(
        `SELECT api_token_id AS id, api_token_name AS name, MAX(created_at) AS newest
         FROM generations
         WHERE user_id = ?${profile} AND source = 'api' AND api_token_id IS NOT NULL
         GROUP BY api_token_id
         ORDER BY newest DESC`,
      )
      .bind(userId, ...(profileId ? [profileId] : []))
      .all<{ id: string; name: string | null }>();
    return (results ?? []).map((row) => ({ id: row.id, name: row.name?.trim() || "API token" }));
  } catch (err) {
    if (isMissingSourceColumn(err)) return [];
    throw err;
  }
}
