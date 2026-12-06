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
 * "Assigns the whole run: 4 outputs" when the picked items leave part of a run out, judged from
 * the outputs already loaded. Null when the picks are whole runs.
 */
export function wholeRunNote(picked: readonly RunItem[], loaded: readonly RunItem[]): string | null {
  const runs = new Set(picked.map(runKey));
  const pickedIds = new Set(picked.map((item) => item.id));
  const inRuns = new Set(loaded.filter((item) => runs.has(runKey(item))).map((item) => item.id));
  for (const id of pickedIds) inRuns.add(id);
  if (inRuns.size <= pickedIds.size) return null;
  return runs.size === 1
    ? `Assigns the whole run: ${outputs(inRuns.size)}`
    : `Assigns the whole runs: ${outputs(inRuns.size)}`;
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
  } else {
    parts.push("Nothing moved.");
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
