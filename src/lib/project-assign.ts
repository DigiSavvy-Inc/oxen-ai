import type { AssignProjectResult } from "../../worker/project-assign";

/**
 * Add to project (#104). Spend counts a run once, so assigning moves whole runs: any output brings
 * every output of its batch. These helpers say so before the request and report what happened.
 */

/** The run a library item belongs to: its batch, or the item alone. */
type RunItem = { id: string; batchId: string | null; projectId?: string | null };

/** Most ids one assign request takes, the same as a bulk delete. */
export const ASSIGN_PROJECT_CHUNK = 200;

function outputs(count: number): string {
  return `${count} ${count === 1 ? "output" : "outputs"}`;
}

function runKey(item: RunItem): string {
  return item.batchId || item.id;
}

/**
 * "Assigns the whole run: 4 outputs" when the picked items leave part of a run out. `runOutputs` is
 * the server's count of every output in those runs; until it arrives the outputs already loaded
 * stand in, which can be short when a run is only partly loaded. Null when the picks are whole runs.
 */
export function wholeRunNote(
  picked: readonly RunItem[],
  loaded: readonly RunItem[],
  runOutputs: number | null = null,
): string | null {
  const runs = new Set(picked.map(runKey));
  const pickedIds = new Set(picked.map((item) => item.id));
  const inRuns = new Set(loaded.filter((item) => runs.has(runKey(item))).map((item) => item.id));
  for (const id of pickedIds) inRuns.add(id);
  const total = runOutputs ?? inRuns.size;
  if (total <= pickedIds.size) return null;
  return runs.size === 1 ? `Assigns the whole run: ${outputs(total)}` : `Assigns the whole runs: ${outputs(total)}`;
}

/**
 * Splits ids into requests of at most `size`, keeping every run's ids in one request. A run split
 * across requests would be counted by each of them.
 */
export function chunkByRun(items: readonly Pick<RunItem, "id" | "batchId">[], size: number): string[][] {
  const runs = new Map<string, string[]>();
  for (const item of items) {
    const key = runKey(item);
    const ids = runs.get(key);
    if (ids) ids.push(item.id);
    else runs.set(key, [item.id]);
  }
  const chunks: string[][] = [];
  let current: string[] = [];
  for (const ids of runs.values()) {
    if (current.length > 0 && current.length + ids.length > size) {
      chunks.push(current);
      current = [];
    }
    for (const id of ids) {
      if (current.length === size) {
        chunks.push(current);
        current = [];
      }
      current.push(id);
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** The project every picked item is already in, or null when they differ or have none. */
export function sharedProjectId(picked: readonly RunItem[]): string | null {
  const first = picked[0]?.projectId ?? null;
  if (!first) return null;
  return picked.every((item) => (item.projectId ?? null) === first) ? first : null;
}

/** True when any picked item sits in a project, so Remove from project has work to do. */
export function anyInProject(picked: readonly RunItem[]): boolean {
  return picked.some((item) => Boolean(item.projectId));
}

/** The results of several chunked requests as one. */
export function mergeAssignResults(results: readonly AssignProjectResult[]): AssignProjectResult {
  return {
    projectId: results[0]?.projectId ?? null,
    assigned: results.reduce((sum, result) => sum + result.assigned, 0),
    outputs: results.reduce((sum, result) => sum + result.outputs, 0),
    batches: [...new Set(results.flatMap((result) => result.batches))],
    skipped: results.flatMap((result) => result.skipped),
  };
}

/** What happened, in plain words: "4 outputs added to The Sponsor. 2 skipped: not yours." */
export function assignNoticeText(result: AssignProjectResult, projectName: string | null): string {
  const parts: string[] = [];
  if (result.assigned > 0) {
    parts.push(
      result.projectId
        ? `${outputs(result.assigned)} added to ${projectName ?? "the project"}.`
        : `${outputs(result.assigned)} removed from their project.`,
    );
  } else if (result.outputs > 0) {
    parts.push(result.projectId ? `Already in ${projectName ?? "that project"}.` : "Not in a project.");
  } else {
    parts.push("Nothing moved.");
  }
  const already = result.outputs - result.assigned;
  if (result.assigned > 0 && already > 0) {
    parts.push(result.projectId ? `${already} already there.` : `${already} already out of every project.`);
  }
  const notYours = result.skipped.filter((skip) => skip.reason === "not-found").length;
  const otherProfile = result.skipped.filter((skip) => skip.reason === "other-profile").length;
  if (notYours > 0) parts.push(`${notYours} skipped: not yours.`);
  if (otherProfile > 0) parts.push(`${otherProfile} skipped: in another profile.`);
  return parts.join(" ");
}

/** "Add to project" for the shown item, "Add 3 to project" for ticked ones. */
export function addToProjectLabel(count: number, fromSelection = true): string {
  return fromSelection ? `Add ${count} to project` : "Add to project";
}
