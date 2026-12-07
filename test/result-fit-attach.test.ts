import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("result frame", () => {
  it("fits a wide image whole instead of cropping its sides", () => {
    const css = read("../src/index.css");
    // Without a bounded column the scaled still takes min(70vh, 720px) × ratio as its width,
    // wider than the frame, and the frame's overflow: hidden crops it.
    expect(css).toMatch(/\.result-media \{[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*\}/);
  });
});

describe("result actions Attach", () => {
  it("attaches the shown output through the Library's attach path", () => {
    const actions = read("../src/components/ResultActions.tsx");
    const app = read("../src/App.tsx");
    expect(actions).toMatch(/onClick=\{\(\) => onAttach\(generation\)\}/);
    expect(actions).toMatch(/disabled=\{attached \|\| !attachSupported\}/);
    expect(actions).toMatch(/\{attached \? "Attached" : "Attach"\}/);
    // Same handler as the Library peek, so project staging and reference limits apply.
    expect(app).toMatch(/<ResultActions[\s\S]*?onAttach=\{addLibraryItem\}/);
    expect(app).toMatch(/<ResultActions[\s\S]*?attached=\{attachedIds\.has\(selected\.id\)\}/);
  });
});
