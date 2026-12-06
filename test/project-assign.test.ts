import { describe, expect, it } from "vitest";
import {
  addToProjectLabel,
  anyInProject,
  assignNoticeText,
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
    expect(assignNoticeText({ projectId: null, assigned: 1, batches: ["a"], skipped: [] }, null)).toBe(
      "1 output removed from their project.",
    );
    expect(
      assignNoticeText({ projectId: "p1", assigned: 0, batches: [], skipped: [{ id: "x", reason: "not-found" }] }, "P"),
    ).toBe("Nothing moved. 1 skipped: not yours.");
  });

  it("adds up chunked requests without counting a run twice", () => {
    const merged = mergeAssignResults([
      { projectId: "p1", assigned: 3, batches: ["a", "b"], skipped: [] },
      { projectId: "p1", assigned: 1, batches: ["b", "c"], skipped: [{ id: "x", reason: "not-found" }] },
    ]);
    expect(merged).toEqual({
      projectId: "p1",
      assigned: 4,
      batches: ["a", "b", "c"],
      skipped: [{ id: "x", reason: "not-found" }],
    });
  });

  it("shows the count on the button like the other selection actions", () => {
    expect(addToProjectLabel(3)).toBe("Add 3 to project");
    expect(addToProjectLabel(1, false)).toBe("Add to project");
  });
});
