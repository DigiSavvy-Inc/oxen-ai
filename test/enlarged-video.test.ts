import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EnlargedVideo } from "../src/components/EnlargedVideo";
import { enlargedClipFit, togglePlayback } from "../src/lib/enlarged-video";

describe("enlarged video playback", () => {
  it("plays a paused clip and pauses a running one", async () => {
    let paused = true;
    const node = {
      get paused() {
        return paused;
      },
      play: () => {
        paused = false;
        return Promise.resolve();
      },
      pause: () => {
        paused = true;
      },
    };
    togglePlayback(node);
    expect(paused).toBe(false);
    togglePlayback(node);
    expect(paused).toBe(true);
  });

  it("ignores a play() the browser rejects", async () => {
    const node = {
      paused: true,
      play: () => Promise.reject(new Error("blocked")),
      pause: () => {
        throw new Error("should not pause");
      },
    };
    expect(() => togglePlayback(node)).not.toThrow();
    await Promise.resolve();
  });

  it("sizes a landscape clip wide and a portrait clip tall", () => {
    expect(enlargedClipFit(null)).toBe("pending");
    expect(enlargedClipFit(Number.NaN)).toBe("pending");
    expect(enlargedClipFit(16 / 9)).toBe("wide");
    expect(enlargedClipFit(1)).toBe("wide");
    expect(enlargedClipFit(9 / 16)).toBe("tall");
  });

  it("paints the still behind the clip and leaves the click for the preview", () => {
    const html = renderToStaticMarkup(
      createElement(EnlargedVideo, {
        src: "https://studio.example/clip.mp4",
        thumbUrl: "https://studio.example/clip.jpg",
        lastFrameUrl: null,
      }),
    );
    expect(html).toContain('class="history-video-wash"');
    expect(html).toContain('src="https://studio.example/clip.jpg"');
    expect(html).toContain('class="history-video-fit"');
    expect(html).toContain('src="https://studio.example/clip.mp4"');
    expect(html).toContain("history-play");
    expect(html).toContain('pointer-events:none');
    expect(html).not.toContain("controls");

    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
    expect(css).toMatch(/\.history-video-fit\.is-sized\s*\{[^}]*object-fit:\s*contain|video\.history-video-fit\s*\{[^}]*object-fit:\s*contain/);
    expect(css).toMatch(/\.history-video-wash\s*\{[^}]*pointer-events:\s*none/);
    expect(css).toMatch(/\.history-video-wash\s*\{[^}]*filter:\s*blur\(/);
    expect(css).toMatch(/video\.history-video-fit\s*\{[^}]*object-fit:\s*contain/);
    expect(css).toMatch(/video\.history-video-fit\s*\{[^}]*pointer-events:\s*none/);
    expect(sidebar).toContain("togglePlayback(node)");
    expect(sidebar).toContain('preview.mediaType !== "video"');
    const frame = sidebar.slice(sidebar.indexOf('className="history-expand-frame"'), sidebar.indexOf("<ExpandPrompt"));
    expect(frame).toContain("DownloadButton");
    expect(frame).toContain('type="checkbox"');
    expect(frame.indexOf("Play video")).toBeLessThan(frame.indexOf("DownloadButton"));
  });
});
