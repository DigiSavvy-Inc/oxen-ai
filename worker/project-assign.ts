/**
 * Shapes for assigning Library media to a project (#104). No bindings here, so the client can
 * share the types.
 */

/** Why a requested id was left alone. `not-found` covers another user's id, so it never leaks. */
export type AssignSkipReason = "not-found" | "other-profile";

export type AssignProjectResult = {
  projectId: string | null;
  /** Generation rows now in the project (or out of every project), batch-mates included. */
  assigned: number;
  /** The runs that moved: each row's `batch_id`, or its id when it has none. */
  batches: string[];
  skipped: { id: string; reason: AssignSkipReason }[];
};
