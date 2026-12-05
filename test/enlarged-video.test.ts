import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EnlargedVideo } from "../src/components/EnlargedVideo";
import {
  clipTimeLabel,
  enlargedClipFit,
  seekVideo,
  togglePlayback,
  togglePlayerFullscreen,
} from "../src/lib/enlarged-video";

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
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-label="Seek"');
    expect(html).toContain('class="history-video-hit"');
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain('aria-label="Expand wide"');
    expect(html).toContain('aria-label="Full screen"');
    expect(html).toContain("video-player-time");
    expect(html).toContain("0:00");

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
    const imageOpen = frame.slice(0, frame.indexOf("is-video"));
    expect(imageOpen).not.toContain("video-player-bar");
    expect(frame).toContain('target.closest(".video-player-bar")');
    expect(css).toMatch(/\.app-shell:has\(\.history-video-stage\.is-wide\) \.sidebar\s*\{[^}]*\+ 320px/);
    expect(css).toMatch(/\.opened-video-frame:has\(\.history-video-stage\.is-wide\)\s*\{[^}]*1280px/);
    expect(css).toMatch(/@container \(min-width: 220px\)\s*\{\s*\.video-player-time\s*\{[^}]*display:\s*block/);
    expect(css).toMatch(/\.history-video-hit\s*\{[^}]*z-index:\s*3/);
    expect(css).toMatch(/\.video-player-bar\s*\{[^}]*touch-action:\s*none/);
    expect(css).toMatch(/\.video-player-bar\s*\{[^}]*z-index:\s*4/);
    expect(css).toMatch(/\.fullsize-backdrop \.opened-video-frame\s*\{[^}]*touch-action:\s*none/);
    expect(css).toContain("@media (pointer: coarse), (max-width: 860px)");
    expect(css).toMatch(/\.video-player-btn\s*\{[^}]*width:\s*44px;\s*height:\s*44px/);
    expect(css).toMatch(/\.video-player-track\s*\{[^}]*height:\s*44px/);
    expect(sidebar).toContain("data-gallery-pick");
    expect(sidebar).not.toContain('role={preview.mediaType === "video"');
  });

  it("seeks when the track is clicked or dragged", () => {
    const node = { duration: 10, currentTime: 0 };
    expect(seekVideo(node, 50, 0, 100)).toBe(true);
    expect(node.currentTime).toBe(5);
    expect(seekVideo(node, 0, 0, 100)).toBe(true);
    expect(node.currentTime).toBe(0);
    expect(seekVideo(node, 240, 0, 100)).toBe(true);
    expect(node.currentTime).toBe(10);
    const empty = { duration: 0, currentTime: 1 };
    expect(seekVideo(empty, 50, 0, 100)).toBe(false);
    expect(empty.currentTime).toBe(1);
    expect(clipTimeLabel(0)).toBe("0:00");
    expect(clipTimeLabel(65)).toBe("1:05");
    expect(clipTimeLabel(Number.NaN)).toBe("0:00");
  });

  it("asks the player for full screen, and leaves when that player is already full screen", async () => {
    const player = {
      requestFullscreen: () => Promise.resolve(),
    };
    let requested = 0;
    let exited = 0;
    player.requestFullscreen = () => {
      requested += 1;
      return Promise.resolve();
    };
    const screen: { fullscreenElement: unknown; exitFullscreen: () => Promise<void> } = {
      fullscreenElement: null,
      exitFullscreen: () => {
        exited += 1;
        return Promise.resolve();
      },
    };
    togglePlayerFullscreen(player, screen);
    expect(requested).toBe(1);
    expect(exited).toBe(0);
    screen.fullscreenElement = player;
    togglePlayerFullscreen(player, screen);
    expect(exited).toBe(1);
    const blocked = {
      requestFullscreen: () => Promise.reject(new Error("blocked")),
    };
    expect(() => togglePlayerFullscreen(blocked, { fullscreenElement: null })).not.toThrow();
    await Promise.resolve();
  });
});
