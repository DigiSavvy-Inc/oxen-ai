import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { StagedVideo } from "../src/components/StagedStill";
import { autoPlayIdOnFinish, playableMedia, showingAutoPlay } from "../src/lib/manual-playback";

describe("manual playback", () => {
  it("starts only the video or audio that just finished on screen", () => {
    expect(playableMedia("video")).toBe("video");
    expect(playableMedia("audio")).toBe("audio");
    expect(playableMedia("image")).toBeNull();

    const finished = {
      id: "run-1",
      mediaType: "video",
      startedHere: true,
      wasActive: true,
      status: "succeeded",
      selectedId: "run-1",
    };
    expect(autoPlayIdOnFinish(finished)).toBe("run-1");
    expect(autoPlayIdOnFinish({ ...finished, mediaType: "audio" })).toBe("run-1");
    // The canvas was empty, so this finish is the one about to be shown.
    expect(autoPlayIdOnFinish({ ...finished, selectedId: null })).toBe("run-1");
  });

  it("stays quiet for a finished run that was not the one just watched", () => {
    const finished = {
      id: "run-1",
      mediaType: "video",
      startedHere: true,
      wasActive: true,
      status: "succeeded",
      selectedId: "run-1",
    };
    expect(autoPlayIdOnFinish({ ...finished, selectedId: "run-2" })).toBeNull();
    expect(autoPlayIdOnFinish({ ...finished, startedHere: false })).toBeNull();
    expect(autoPlayIdOnFinish({ ...finished, wasActive: false })).toBeNull();
    expect(autoPlayIdOnFinish({ ...finished, status: "failed" })).toBeNull();
    expect(autoPlayIdOnFinish({ ...finished, status: "processing" })).toBeNull();
    expect(autoPlayIdOnFinish({ ...finished, mediaType: "image" })).toBeNull();
    // Selecting that finished run later is not the finish moment.
    expect(showingAutoPlay("run-1", null)).toBe(false);
    expect(showingAutoPlay("run-2", "run-1")).toBe(false);
    expect(showingAutoPlay("run-1", "run-1")).toBe(true);
    expect(showingAutoPlay(null, "run-1")).toBe(false);
  });

  it("wires the result view to that finish, and leaves a selected file paused", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const canvas = readFileSync(new URL("../src/components/Canvas.tsx", import.meta.url), "utf8");
    const gallery = readFileSync(new URL("../src/components/GalleryBrowser.tsx", import.meta.url), "utf8");
    const jobs = readFileSync(new URL("../src/components/ProjectJobs.tsx", import.meta.url), "utf8");
    const assets = readFileSync(new URL("../src/components/CollectionAssets.tsx", import.meta.url), "utf8");
    expect(app).toContain("showingAutoPlay(selected?.id, autoPlayId.current)");
    expect(app).not.toContain("autoPlay={Boolean(selected && startedHere.current.has(selected.id))}");
    expect(canvas).toContain('preload="metadata"');
    expect(canvas).toContain("autoPlay={Boolean(autoPlay)}");
    expect(gallery).not.toContain('autoPlay={fit.mediaType === "video"}');
    expect(gallery).toContain("openSlide(item, true)");
    expect(jobs).not.toContain('autoPlay={fit.mediaType === "video"}');
    expect(assets).not.toContain("video.play()");
    expect(assets).not.toContain("autoPlay");
    const paused = renderToStaticMarkup(
      createElement(StagedVideo, { src: "clip.mp4", poster: "still.jpg", controls: true }),
    );
    expect(paused).toContain("<video");
    expect(paused).toContain("controls");
    expect(paused).not.toContain("autoplay");
  });
});
