import { describe, expect, it } from "vitest";
import {
  addToProjectLabel,
  anyInProject,
  assignNoticeText,
  chunkByRun,
  mergeAssignResults,
  sharedProjectId,
  wholeRunNote,
} from "../src/lib/project-assign";

const run = (batch: string, size: number, projectId: string | null = null) =>
  Array.from({ length: size }, (_, index) => ({ id: `${batch}-${index}`, batchId: batch, projectId }));

describe("wholeRunNote", () => {
  it("warns when a pick covers only part of a run, since spend moves the whole run", () => {
    const loaded = [...run("a", 4), ...run("b", 1)];
    expect(wholeRunNote([loaded[0]!], loaded)).toBe("Assigns the whole run: 4 outputs");
    expect(wholeRunNote([loaded[0]!, loaded[4]!], loaded)).toBe("Assigns the whole runs: 5 outputs");
  });

  it("trusts the server's run size over a partly loaded page", () => {
    // Only 2 of the run's 4 outputs are loaded, and both are picked.
    const loaded = run("a", 2);
    expect(wholeRunNote(loaded, loaded)).toBeNull();
    expect(wholeRunNote(loaded, loaded, 4)).toBe("Assigns the whole run: 4 outputs");
    expect(wholeRunNote(loaded, loaded, 2)).toBeNull();
  });

  it("says nothing when the picks are whole runs", () => {
    const loaded = [...run("a", 2), { id: "solo", batchId: null }];
    expect(wholeRunNote(loaded, loaded)).toBeNull();
    expect(wholeRunNote([loaded[2]!], loaded)).toBeNull();
  });
});

describe("current project", () => {
  it("marks a project only when every pick is in it", () => {
    expect(sharedProjectId(run("a", 2, "p1"))).toBe("p1");
    expect(sharedProjectId([...run("a", 1, "p1"), ...run("b", 1, "p2")])).toBeNull();
    expect(sharedProjectId([...run("a", 1, "p1"), ...run("b", 1)])).toBeNull();
    expect(anyInProject([...run("a", 1), ...run("b", 1, "p2")])).toBe(true);
    expect(anyInProject(run("a", 2))).toBe(false);
  });
});

describe("assignNoticeText", () => {
  it("says what moved and what was skipped, in plain words", () => {
    expect(
      assignNoticeText(
        {
          projectId: "p1",
          assigned: 4,
          outputs: 4,
          batches: ["a"],
          skipped: [
            { id: "x", reason: "not-found" },
            { id: "y", reason: "not-found" },
            { id: "z", reason: "other-profile" },
          ],
        },
        "The Sponsor",
      ),
    ).toBe("4 outputs added to The Sponsor. 2 skipped: not yours. 1 skipped: in another profile.");
    expect(assignNoticeText({ projectId: null, assigned: 1, outputs: 1, batches: ["a"], skipped: [] }, null)).toBe(
      "1 output removed from their project.",
    );
    expect(
      assignNoticeText({ projectId: "p1", assigned: 0, outputs: 0, batches: [], skipped: [{ id: "x", reason: "not-found" }] }, "P"),
    ).toBe("Nothing moved. 1 skipped: not yours.");
  });

  it("does not claim outputs moved when they were already in the project", () => {
    expect(assignNoticeText({ projectId: "p1", assigned: 1, outputs: 4, batches: ["a", "b"], skipped: [] }, "P")).toBe(
      "1 output added to P. 3 already there.",
    );
    expect(assignNoticeText({ projectId: "p1", assigned: 0, outputs: 2, batches: ["a"], skipped: [] }, "P")).toBe(
      "Already in P.",
    );
  });

  it("adds up chunked requests without counting a run twice", () => {
    const merged = mergeAssignResults([
      { projectId: "p1", assigned: 3, outputs: 3, batches: ["a", "b"], skipped: [] },
      { projectId: "p1", assigned: 1, outputs: 1, batches: ["c"], skipped: [{ id: "x", reason: "not-found" }] },
    ]);
    expect(merged).toEqual({
      projectId: "p1",
      assigned: 4,
      outputs: 4,
      batches: ["a", "b", "c"],
      skipped: [{ id: "x", reason: "not-found" }],
    });
  });

  it("keeps every run's ids in one request, so no request counts a run another already moved", () => {
    const items = [...run("a", 3), ...run("b", 3), { id: "solo", batchId: null }, run("a", 4)[3]!];
    const chunks = chunkByRun(items, 4);
    expect(chunks).toEqual([
      ["a-0", "a-1", "a-2", "a-3"],
      ["b-0", "b-1", "b-2", "solo"],
    ]);
  });

  it("shows the count on the button like the other selection actions", () => {
    expect(addToProjectLabel(3)).toBe("Add 3 to project");
    expect(addToProjectLabel(1, false)).toBe("Add to project");
  });
});
