import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("phone library peek video", () => {
  it("spans the whole frame instead of leaving room on the right for a last-frame thumb", () => {
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    // The phone peek block: the one that also caps the peek media at 42dvh.
    const start = css.lastIndexOf("@media (max-width: 860px) {", css.indexOf("max-height: min(42dvh, 320px)"));
    const block = css.slice(start, css.indexOf("\n}\n", start));
    // The base rule caps the video at 100% - 96px so a last frame fits beside it; on a phone that
    // left an empty strip when the run had no last frame, and a squeezed video when it had one.
    expect(block).toMatch(/\.library-peek-media \.last-frame-pair \{[^}]*flex-direction: column;/);
    expect(block).toMatch(/\.library-peek-media \.last-frame-pair video \{[^}]*width: 100%;[^}]*max-width: 100%;/);
  });
});
