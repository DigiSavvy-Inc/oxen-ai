import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("full-size view backdrop", () => {
  it("fills the space around the fitted media with the blurred thumb, not a plain backdrop", () => {
    const view = readFileSync(new URL("../src/components/FullSizeMedia.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(view).toMatch(/poster \? <img className="fullsize-wash" src=\{poster\}/);
    // Scoped to the backdrop so its own img rules (object-fit: contain, max-width) can't shrink the wash.
    expect(css).toMatch(/\.fullsize-backdrop img\.fullsize-wash \{[^}]*object-fit: cover;[^}]*filter: blur\(/);
    expect(css).toMatch(/\.fullsize-backdrop img\.fullsize-wash \{[^}]*pointer-events: none/);
    expect(css).toMatch(/\.fullsize-backdrop:has\(> \.fullsize-wash\) \{\s*background: var\(--neutral-2\)/);
  });
});
