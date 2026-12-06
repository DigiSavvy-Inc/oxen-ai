import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Canvas } from "../src/components/Canvas";
import { ResultActions } from "../src/components/ResultActions";
import { RunsGrid } from "../src/components/RunsGrid";
import type { Generation } from "../src/lib/api";
import { groupGenerationBatches } from "../src/lib/batches";

function gen(partial: Partial<Generation> & Pick<Generation, "id">): Generation {
  return {
    oxenGenerationId: partial.id,
    mode: "text-to-image",
    model: "flux",
    prompt: "ox",
    status: "succeeded",
    mediaType: "image",
    resultUrl: null,
    errorMessage: null,
    batchId: null,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

const noGallery = async () => ({ kind: "error", message: "unused" }) as const;

function actions(generation: Generation, variants: Generation[] = [generation]): string {
  return renderToStaticMarkup(
    createElement(ResultActions, {
      generation,
      variants,
      summaries: [],
      onAddToGallery: noGallery,
      onCreateGallery: noGallery,
    }),
  );
}

describe("ResultActions", () => {
  const done = gen({ id: "a", resultUrl: "https://studio.example/a.png", resultKey: "u/1/a.png" });

  it("offers Extend and Edit only as disabled slots for #99", () => {
    const html = actions(done);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Coming with #99"[^>]*>Extend<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Coming with #99"[^>]*>Edit<\/button>/);
    expect(html).not.toContain("Use last frame");
  });

  it("puts Download last, as an icon button, with Download all only for a set", () => {
    const html = actions(done);
    expect(html).toContain('aria-label="Download"');
    expect(html.lastIndexOf("Add to gallery")).toBeLessThan(html.indexOf('aria-label="Download"'));
    expect(html).not.toContain("Download all");
    const second = gen({ id: "b", resultUrl: "https://studio.example/b.png", batchId: "x" });
    expect(actions(done, [done, second])).toContain('aria-label="Download all 2 completed"');
  });

  it("is not shown while a run is in flight or failed", () => {
    expect(actions(gen({ id: "q", status: "queued" }))).toBe("");
    expect(actions(gen({ id: "f", status: "failed" }))).toBe("");
  });

  it("moved Download out of the result frame rather than copying it", () => {
    const canvas = readFileSync(new URL("../src/components/Canvas.tsx", import.meta.url), "utf8");
    expect(canvas).not.toContain("media-actions");
    expect(canvas).not.toContain("downloadAllMedia");
    const html = renderToStaticMarkup(
      createElement(Canvas, {
        generation: done,
        variants: [done],
        onSelect: () => undefined,
        onTagsChange: () => undefined,
      }),
    );
    expect(html).not.toContain('aria-label="Download"');
  });
});

describe("RunsGrid", () => {
  function grid(items: Generation[], currentId: string | null = null): string {
    return renderToStaticMarkup(
      createElement(RunsGrid, {
        runs: groupGenerationBatches(items),
        currentId,
        onSelect: () => undefined,
      }),
    );
  }

  it("is not rendered with no runs in the session", () => {
    expect(grid([])).toBe("");
  });

  it("names each run's state in words, never the frame's own status text", () => {
    const html = grid([
      gen({ id: "r", status: "processing", mediaType: "video", batchId: "r" }),
      gen({ id: "q", status: "queued", mediaType: "video", batchId: "q" }),
      gen({ id: "f", status: "failed", batchId: "f" }),
    ]);
    expect(html).toContain('aria-label="Video run, rendering"');
    expect(html).toContain(">Rendering<");
    expect(html).toContain('aria-label="Video run, queued"');
    expect(html).toContain(">Queued<");
    expect(html).toContain('aria-label="Image run, failed"');
    expect(html).toContain(">Failed<");
    // e2e/frames.spec.ts looks for "processing" inside .workspace.
    expect(html.toLowerCase()).not.toContain("processing");
  });

  it("shows the small thumbnail of a finished run, never the full file", () => {
    const html = grid([
      gen({ id: "1", batchId: "b", resultUrl: "https://studio.example/full.png", thumbUrl: "https://studio.example/thumb.png" }),
      gen({ id: "2", batchId: "b", resultUrl: "https://studio.example/full2.png" }),
    ]);
    expect(html).toContain("https://studio.example/thumb.png");
    expect(html).not.toContain("full.png");
    expect(html).toContain('aria-label="Image run, 2 outputs"');
  });

  it("marks the run on the canvas as current", () => {
    const html = grid(
      [gen({ id: "1", batchId: "b" }), gen({ id: "2", batchId: "b" }), gen({ id: "3", batchId: "c" })],
      "2",
    );
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/class="runs-tile is-done is-current"[^>]*aria-label="Image run, 2 outputs"[^>]*aria-current="true"/);
  });
});
