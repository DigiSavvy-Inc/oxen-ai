import type { GenerationOrigin, SourceTokenJson } from "./generation-source";

/** Reads and writes for a generation's origin (#97). Before migration 0036 they do nothing. */

export function isMissingSourceColumn(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /no such column/i.test(message);
}

/**
 * Records an API run's origin on its rows, every output of the request in one statement. Web runs
 * need nothing: the column defaults to 'web'.
 */
export async function stampGenerationSource(
  db: D1Database,
  userId: string,
  ids: readonly string[],
  origin: GenerationOrigin,
): Promise<void> {
  if (origin.source === "web" || ids.length === 0) return;
  const placeholders = ids.map(() => "?").join(", ");
  try {
    await db
      .prepare(
        `UPDATE generations SET source = 'api', api_token_id = ?, api_token_name = ?, client_note = ?
         WHERE user_id = ? AND id IN (${placeholders})`,
      )
      .bind(origin.tokenId, origin.tokenName, origin.note, userId, ...ids)
      .run();
  } catch (err) {
    if (!isMissingSourceColumn(err)) throw err;
  }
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
