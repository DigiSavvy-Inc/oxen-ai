import type { AssignProjectResult } from "./project-assign";
import { projectProfileId } from "./projects";

export type { AssignProjectResult, AssignSkipReason } from "./project-assign";

/**
 * Assign Library media to a project (#104). Spend counts a batch once, so a run moves as a whole:
 * any output of a batch brings every row with the same `batch_id`. Only `project_id` changes; the
 * project's defaults, files, galleries, and Cast are untouched.
 */

/** D1 allows 100 bound parameters per statement; three go to the project, user, and profile. */
const ID_CHUNK = 90;

/** A project id, null to remove from the project, or undefined when the value is neither. */
export function acceptAssignProjectId(raw: unknown): string | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== "string") return undefined;
  const id = raw.trim();
  return id && id.length <= 128 ? id : undefined;
}

/** True when the project is this user's and sits on the profile the request works in. */
export async function projectAssignable(
  db: D1Database,
  userId: string,
  profileId: string | null,
  projectId: string,
): Promise<boolean> {
  const owner = await projectProfileId(db, userId, projectId);
  if (owner === undefined) return false;
  return profileId == null || owner === profileId;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * Sets `project_id` on every row of the batches the ids belong to. Ids that are not this user's,
 * or that sit on another profile, are skipped and reported; they never fail the request. A dry run
 * changes nothing and reports the run sizes, so the UI can say how many outputs a pick brings.
 */
export async function assignGenerationsToProject(
  db: D1Database,
  userId: string,
  profileId: string | null,
  ids: readonly string[],
  projectId: string | null,
  options: { dryRun?: boolean } = {},
): Promise<AssignProjectResult> {
  const found = new Map<string, { batch_id: string | null; profile_id: string | null }>();
  for (const chunk of chunked(ids, ID_CHUNK)) {
    const marks = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(`SELECT id, batch_id, profile_id FROM generations WHERE user_id = ? AND id IN (${marks})`)
      .bind(userId, ...chunk)
      .all<{ id: string; batch_id: string | null; profile_id: string | null }>();
    for (const row of results ?? []) found.set(row.id, row);
  }

  const skipped: AssignProjectResult["skipped"] = [];
  const batches = new Set<string>();
  for (const id of ids) {
    const row = found.get(id);
    if (!row) skipped.push({ id, reason: "not-found" });
    else if (profileId != null && row.profile_id !== profileId) skipped.push({ id, reason: "other-profile" });
    else batches.add(row.batch_id || id);
  }

  const keys = [...batches];
  const profile = profileId != null ? " AND profile_id = ?" : "";
  let assigned = 0;
  let outputs = 0;
  for (const chunk of chunked(keys, ID_CHUNK)) {
    const marks = chunk.map(() => "?").join(", ");
    const scope = [userId, ...(profileId != null ? [profileId] : []), ...chunk];
    const where = `user_id = ?${profile} AND COALESCE(batch_id, id) IN (${marks})`;
    const counts = await db
      .prepare(`SELECT COUNT(*) AS total, SUM(project_id IS NOT ?) AS moving FROM generations WHERE ${where}`)
      .bind(projectId, ...scope)
      .first<{ total: number | null; moving: number | null }>();
    outputs += Number(counts?.total ?? 0);
    if (options.dryRun) {
      assigned += Number(counts?.moving ?? 0);
      continue;
    }
    // Rows already in the target are left out, so `assigned` counts only what moved.
    const outcome = await db
      .prepare(`UPDATE generations SET project_id = ? WHERE ${where} AND project_id IS NOT ?`)
      .bind(projectId, ...scope, projectId)
      .run();
    assigned += Number(outcome.meta?.changes ?? 0);
  }
  return { projectId, assigned, outputs, batches: keys, skipped };
}
