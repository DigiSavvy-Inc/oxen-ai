import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("full-size next and previous", () => {
  const media = readFileSync(new URL("../src/components/FullSizeMedia.tsx", import.meta.url), "utf8");

  it("shows the next and previous image without a slide transform", () => {
    expect(media).not.toMatch(/translate3d|translateX|placeTrack|TRACK_EASE/);
    expect(media).not.toMatch(/style=\{\{[^}]*transform/);

    const previous = buttonHandler(media, "Previous");
    const next = buttonHandler(media, "Next");
    expect(previous).toContain("step(-1)");
    expect(next).toContain("step(1)");
    expect(previous).not.toMatch(/transform|placeTrack|beginSettle/);
    expect(next).not.toMatch(/transform|placeTrack|beginSettle/);

    expect(media).toContain("stepRef.current(event.key === \"ArrowLeft\" ? -1 : 1)");
    expect(media).toContain("stepRef.current(delta)");
    expect(media).toContain("step(pointerSwipe(");
    expect(media).toContain("if (!canCycle || !onSlide || delta === 0) return");
  });
});

function buttonHandler(source: string, label: string): string {
  const start = source.indexOf(`aria-label="${label}"`);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("</button>", start);
  return source.slice(start, end);
}
