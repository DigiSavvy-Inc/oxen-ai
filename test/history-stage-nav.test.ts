import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { historyNeighbor, historyStageOrder } from "../src/lib/history-stage-nav";

describe("history stage arrows", () => {
  const batches = [
    { id: "solo", items: [{ id: "one" }] },
    { id: "set", items: [{ id: "a" }, { id: "b" }] },
    { id: "tail", items: [{ id: "z" }] },
  ];

  it("walks every output in grid order, including a single opened from the scroll", () => {
    const order = historyStageOrder(batches);
    expect(order.map((step) => step.itemId)).toEqual(["one", "a", "b", "z"]);
    expect(historyNeighbor(order, "one")).toEqual({
      prev: null,
      next: { batchId: "set", itemId: "a" },
    });
    expect(historyNeighbor(order, "a")).toEqual({
      prev: { batchId: "solo", itemId: "one" },
      next: { batchId: "set", itemId: "b" },
    });
    expect(historyNeighbor(order, "b")).toEqual({
      prev: { batchId: "set", itemId: "a" },
      next: { batchId: "tail", itemId: "z" },
    });
    expect(historyNeighbor(order, "z").next).toBeNull();
    expect(historyNeighbor(order, "missing")).toEqual({ prev: null, next: null });
    expect(historyNeighbor(order, null)).toEqual({ prev: null, next: null });
  });

  it("puts the arrows on the opened stage and steps with the keyboard without a slide", () => {
    const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(sidebar).toContain('aria-label="Previous"');
    expect(sidebar).toContain('aria-label="Next"');
    expect(sidebar).toContain("history-stage-nav is-prev");
    expect(sidebar).toContain("history-stage-nav is-next");
    expect(sidebar).toContain('goStageNeighbor(-1)');
    expect(sidebar).toContain("goStageNeighbor(1)");
    expect(sidebar).toContain('event.key === "ArrowLeft" ? -1 : 1');
    expect(sidebar).toContain('.video-player-bar');
    expect(sidebar).toContain('type: "step"');
    expect(sidebar).not.toMatch(/history-stage-nav[\s\S]{0,80}transform/);
    expect(css).toContain(".history-stage-nav.is-prev");
    expect(css).toContain(".history-stage-nav.is-next");
    expect(css).not.toMatch(/\.history-stage-nav\s*\{[^}]*transform/);

    const frame = sidebar.slice(
      sidebar.indexOf('className="history-expand-frame"'),
      sidebar.indexOf("history-expand-versions"),
    );
    expect(frame).toContain("history-stage-nav is-prev");
    expect(frame).toContain("history-stage-nav is-next");
    expect(frame).toContain("DownloadButton");
  });
});
