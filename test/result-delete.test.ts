import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("result delete", () => {
  it("puts Delete in the result actions once there is a file, and keeps it in the frame header before that", () => {
    // One Delete control per view: the header one would otherwise sit far from the actions people look at.
    const actions = readFileSync(new URL("../src/components/ResultActions.tsx", import.meta.url), "utf8");
    const canvas = readFileSync(new URL("../src/components/Canvas.tsx", import.meta.url), "utf8");
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(actions).toContain("<DeleteMenu");
    expect(actions).toContain("elsewhere={elsewhereLabel([generation])}");
    expect(canvas).toMatch(/onDelete && \(generation\.status !== "succeeded" \|\| !generation\.resultUrl\) \? \(\s*<DeleteMenu/);
    expect(app).toMatch(/<ResultActions[\s\S]*?onDelete=\{\(id, scope\) => void deleteMedia\(\[id\], scope\)\}/);
  });
});
