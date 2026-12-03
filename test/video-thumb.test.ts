import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VideoTileStill } from "../src/components/VideoTileStill";
import { videoImagePoster, videoStillSource, washSize } from "../src/lib/video-still";
import {
  clampVideoThumbSeconds,
  videoStillTime,
  videoThumbMs,
  videoThumbSecondsFromMs,
} from "../worker/video-thumb";

describe("gallery video stills", () => {
  it("clamps the setting to tenths of a second", () => {
    expect(clampVideoThumbSeconds("1.24")).toBe(1.2);
    expect(clampVideoThumbSeconds(-4)).toBe(0);
    expect(clampVideoThumbSeconds(400)).toBe(120);
    expect(clampVideoThumbSeconds("nope")).toBe(1);
    expect(videoThumbMs(1.2)).toBe(1200);
    expect(videoThumbSecondsFromMs(1200)).toBe(1.2);
  });

  it("uses the last moment when the clip is shorter than the setting", () => {
    expect(videoStillTime(1, 8)).toBe(1);
    expect(videoStillTime(5, 1.2)).toBeCloseTo(1.15);
    expect(videoStillTime(0, 4)).toBe(0);
    expect(videoStillTime(2, Number.NaN)).toBe(2);
  });

  it("keeps a stored image and grabs the clip only when the tile has none", () => {
    const thumb = videoImagePoster("https://studio.example/clip.jpg", "https://studio.example/last.jpg");
    expect(thumb).toBe("https://studio.example/clip.jpg");
    expect(videoStillSource("video", "https://studio.example/clip.mp4", thumb)).toBeNull();

    const last = videoImagePoster("https://studio.example/clip.mp4", "https://studio.example/last.jpg");
    expect(last).toBe("https://studio.example/last.jpg");
    expect(videoStillSource("video", "https://studio.example/clip.mp4", last)).toBeNull();

    expect(videoImagePoster("https://studio.example/clip.mp4", null)).toBeNull();
    expect(videoImagePoster(null, null)).toBeNull();
    expect(videoStillSource("video", " https://studio.example/clip.mp4 ", null)).toBe(
      "https://studio.example/clip.mp4",
    );
    expect(videoStillSource("image", "https://studio.example/a.png", null)).toBeNull();
    expect(videoStillSource("video", "  ", null)).toBeNull();
  });

  it("paints the stored image on a small tile and leaves a bare clip on the play glyph", () => {
    const stored = renderToStaticMarkup(
      createElement(VideoTileStill, {
        mediaType: "video",
        thumbUrl: "https://studio.example/clip.jpg",
        resultUrl: "https://studio.example/clip.mp4",
      }),
    );
    expect(stored).toContain('src="https://studio.example/clip.jpg"');
    expect(stored).not.toContain("clip.mp4");

    const bare = renderToStaticMarkup(
      createElement(VideoTileStill, {
        mediaType: "video",
        thumbUrl: null,
        resultUrl: "https://studio.example/bare.mp4",
        fallback: createElement("span", null, "play"),
      }),
    );
    expect(bare).toBe("<span>play</span>");

    const image = renderToStaticMarkup(
      createElement(VideoTileStill, {
        mediaType: "image",
        thumbUrl: "https://studio.example/a.png",
        resultUrl: "https://studio.example/a.png",
      }),
    );
    expect(image).toBe("");
  });

  it("keeps the blurred fill small", () => {
    expect(washSize(1920, 1080)).toEqual({ width: 64, height: 36 });
    expect(washSize(720, 1280)).toEqual({ width: 36, height: 64 });
    expect(washSize(40, 20)).toEqual({ width: 40, height: 20 });
    expect(washSize(0, 10)).toEqual({ width: 1, height: 1 });
  });

  it("uses the same still on the library tile, the canvas strip, and the peek", () => {
    const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
    const canvas = readFileSync(new URL("../src/components/Canvas.tsx", import.meta.url), "utf8");
    const peek = readFileSync(new URL("../src/components/LibraryPeek.tsx", import.meta.url), "utf8");
    const staged = readFileSync(new URL("../src/components/StagedStill.tsx", import.meta.url), "utf8");
    const tile = sidebar.slice(sidebar.indexOf("function TileFace"), sidebar.indexOf("function PreviewFace"));
    expect(tile).toContain("<VideoTileStill");
    expect(tile).toContain("<VideoPlayMark />");
    expect(tile).not.toContain("<video");
    expect(canvas).toContain("<VariationThumbFace");
    expect(canvas).toContain("<VideoTileStill");
    expect(peek).toContain("<PeekVariantThumb");
    expect(peek).toContain("<VideoTileStill");
    expect(peek).toContain("<PeekVideo");
    expect(staged).toContain("useCapturedVideoStill");
  });
});