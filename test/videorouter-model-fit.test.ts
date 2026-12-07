import { describe, expect, it } from "vitest";
import {
  needsSourceVideo,
  providerModelEntries,
  providerModelLimits,
  providerModelMisfit,
  providerModelPrice,
  providerModelPriceLabel,
  sortFittingFirst,
  type VideoRouterControls,
} from "../src/lib/providers";
import { controlsFromVideoRouterModel, quoteFromEstimate } from "../worker/providers/videorouter";

// Rows copied from the live GET /v1/models list on 2026-12-07.
const seedance = controlsFromVideoRouterModel({
  id: "fal/seedance-2.5",
  type: "video",
  endpoint: "/v1/videos",
  pricing: {
    unit: "second",
    rates: { "480p": 0.2205, "720p": 0.473, "1080p": 1.164 },
    reference_video_rates: { "480p": 0.1323, "720p": 0.2838, "1080p": 0.6984 },
  },
  capabilities: {
    start_image_url: true,
    end_image_url: true,
    input_references: { images: 30, videos: 10, audio: 10, combined: 50 },
    duration_secs: { min: 4, max: 15, step: 1 },
  },
});
const imagesOnly = controlsFromVideoRouterModel({
  id: "socheap/seedance-2.5",
  type: "video",
  endpoint: "/v1/videos",
  pricing: { unit: "second", rates: { "480p": 0.092 } },
  capabilities: {
    start_image_url: true,
    input_references: { images: 30, videos: 0, audio: 0, combined: 30 },
    duration_secs: { min: 4, max: 15, step: 1 },
  },
});
const extend = controlsFromVideoRouterModel({
  id: "fal/flux-3-extend",
  type: "video",
  endpoint: "/v1/videos",
  pricing: { unit: "second", rates: { "720p": 0.41 } },
  capabilities: {
    start_image_url: false,
    input_references: { images: 0, videos: 1, audio: 0, combined: 1 },
    duration_secs: { min: 5, max: 20, step: 1 },
  },
});
const framesOnly = controlsFromVideoRouterModel({
  id: "kie/kling-v3",
  type: "video",
  endpoint: "/v1/videos",
  pricing: { unit: "second", rates: { "720p": 0.0755 } },
  capabilities: { start_image_url: true, end_image_url: true, input_references: null },
});
const none = { image: 0, video: 0, audio: 0 };

describe("which VideoRouter rows each mode offers", () => {
  it("keeps extend and motion rows out of Text → Video: with no clip they can only fail", () => {
    expect(needsSourceVideo(extend)).toBe(true);
    expect(needsSourceVideo(seedance)).toBe(false);
    const ids = (mode: Parameters<typeof providerModelEntries>[1]) =>
      providerModelEntries([seedance, extend], mode).map((entry) => entry.id);
    expect(ids("text-to-video")).toEqual(["fal/seedance-2.5"]);
    expect(ids("video-to-video")).toEqual(["fal/seedance-2.5", "fal/flux-3-extend"]);
  });
});

describe("what a row takes, in the menu", () => {
  it("lists reference limits, or the frames a frames-only row takes", () => {
    expect(providerModelLimits(seedance)).toBe("30 img · 10 vid · 10 aud");
    expect(providerModelLimits(imagesOnly)).toBe("30 img");
    expect(providerModelLimits(framesOnly)).toBe("first/last frame");
  });

  it("says why a row would skip attached files, so the pick is not a surprise", () => {
    expect(providerModelMisfit(seedance, { image: 2, video: 1, audio: 1 })).toBeNull();
    expect(providerModelMisfit(imagesOnly, { image: 2, video: 1, audio: 0 })).toBe("Takes no videos");
    expect(providerModelMisfit(framesOnly, { image: 3, video: 0, audio: 0 })).toBe("Takes 2 images at most");
    expect(providerModelMisfit(framesOnly, { image: 2, video: 0, audio: 0 })).toBeNull();
    expect(providerModelMisfit(imagesOnly, none)).toBeNull();
  });

  it("puts rows that take everything attached first and keeps the price order within each group", () => {
    const rows = [{ id: "socheap/seedance-2.5" }, { id: "fal/seedance-2.5" }, { id: "kie/kling-v3" }];
    const misfit = (id: string) => (id === "fal/seedance-2.5" ? null : "Takes no videos");
    expect(sortFittingFirst(rows, misfit).map((row) => row.id)).toEqual([
      "fal/seedance-2.5",
      "socheap/seedance-2.5",
      "kie/kling-v3",
    ]);
  });
});

describe("price with a reference video", () => {
  // Estimate checks: fal/seedance-2.5, 5 s at 480p is $1.130; with a 5 s reference video it is
  // $1.356 = (5 + 5) s × 0.1323 × 1.025. The reference rate card replaces the plain one, and the
  // reference video's own seconds are billed too.
  it("switches to the reference rate card and says what each reference second adds", () => {
    const plain = providerModelPrice(seedance, { duration: 5, resolution: "480p", count: 1 });
    expect(plain?.usd).toBe(1.1301);
    const withRef = providerModelPrice(seedance, { duration: 5, resolution: "480p", count: 1, referenceVideo: true });
    expect(withRef?.usd).toBe(0.678);
    expect(withRef?.perReferenceSecond).toBeCloseTo(0.1323 * 1.025, 5);
    expect(withRef!.usd + 5 * withRef!.perReferenceSecond!).toBeCloseTo(1.356075, 3);
    expect(providerModelPriceLabel(withRef!)).toBe("about $0.68 · 5s · 480p · + $0.14/s of ref video");
  });

  it("falls back to the plain rates when the row lists no reference card", () => {
    const price = providerModelPrice(imagesOnly as VideoRouterControls, {
      duration: 5,
      resolution: "480p",
      count: 1,
      referenceVideo: true,
    });
    expect(price?.usd).toBe(0.4715);
    expect(price?.perReferenceSecond).toBeCloseTo(0.092 * 1.025, 5);
  });
});

describe("estimate notes", () => {
  it("keeps the note on a priced quote: it is the only thing that says why a reference video costs more", () => {
    const quote = quoteFromEstimate({
      estimated_cost_usd: 4.773384,
      max_cost_usd: 4.773384,
      notes: ["reference_video_secs not given: reference videos priced at this model's longest accepted length"],
      request_check: { accepted: true, adjusted: {}, ignored_fields: [], unverified: [] },
    });
    expect(quote?.notes).toEqual([
      "reference_video_secs not given: reference videos priced at this model's longest accepted length",
    ]);
  });
});
