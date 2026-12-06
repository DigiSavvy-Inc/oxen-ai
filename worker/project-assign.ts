/**
 * Shapes for assigning Library media to a project (#104). No bindings here, so the client can
 * share the types.
 */

/** Why a requested id was left alone. `not-found` covers another user's id, so it never leaks. */
export type AssignSkipReason = "not-found" | "other-profile";

export type AssignProjectResult = {
  projectId: string | null;
  /**
   * Generation rows whose project changed, batch-mates included. Rows already in the target are
   * not counted. On a dry run, the rows that would change.
   */
  assigned: number;
  /** Every row in the runs the ids belong to, whether or not it moved. */
  outputs: number;
  /** The runs the ids belong to: each row's `batch_id`, or its id when it has none. */
  batches: string[];
  skipped: { id: string; reason: AssignSkipReason }[];
};
