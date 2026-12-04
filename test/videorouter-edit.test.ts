import { afterEach, describe, expect, it } from "vitest";
import { clipSecsToSend, editClipSecsField, measureClipSeconds } from "../src/lib/clip-length";
import {
  providerModelControls,
  providerModelEntries,
  providerModelPrice,
  type VideoRouterControls,
} from "../src/lib/providers";
import { providerJobFromBody } from "../worker/providers/job";
import type { ProviderJob } from "../worker/providers/types";
import {
  controlsFromVideoRouterModel,
  enqueueVideoRouterJobs,
  isVideoEditModel,
  quoteFromEstimate,
  resetVideoRouterModelCache,
  videoRouterBody,
  videoRouterProvider,
  type VideoRouterModel,
} from "../worker/providers/videorouter";

/**
 * #100. Fixtures copy the shapes of live `GET /v1/models` rows (2026-12-04). Rates are illustrative;
 * the capability fields and pricing units are as listed.
 */

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetVideoRouterModelCache();
});

/** The shape every edit row has, and 59 rows in all, some of them plain text-to-video. */
function editShape(id: string, unit = "second"): VideoRouterModel {
  return {
    id,
    name: id,
    type: "video",
    endpoint: "/v1/videos",
    pricing: { currency: "USD", unit, rates: { "720p": 0.1, "1080p": 0.2 }, platform_fee_rate: 0.025 },
    capabilities: {
      start_image_url: false,
      end_image_url: false,
      keyframes: false,
      input_references: null,
      generate_audio: false,
      duration_secs: null,
      aspect_ratios: ["16:9", "9:16"],
      reference_aspect_ratios: null,
    },
  };
}

const WAN_EDIT = editShape("wavespeed/wan-3.0-edit");
const ALEPH = editShape("runway/aleph-2");
const KLING_EDIT = editShape("fal/kling-v4.0-edit");
const FLUX_EDIT_VIDEO = editShape("flux-3-edit-video");
const WAN_T2V = editShape("together/wan-2.7-t2v");
const VEO = editShape("deepinfra/veo-3.1");
/** Upscalers share the shape but are priced `variable`. */
const UPSCALER = editShape("fal/topaz-video-upscale", "variable");

function extendRow(id: string, duration: Record<string, unknown>): VideoRouterModel {
  return {
    id,
    name: id,
    type: "video",
    endpoint: "/v1/videos",
    pricing: { currency: "USD", unit: "second", rates: { "720p": 0.15 }, platform_fee_rate: 0.025 },
    capabilities: {
      start_image_url: false,
      end_image_url: false,
      keyframes: false,
      input_references: { images: 0, videos: 1, audio: 0, combined: 1 },
      generate_audio: false,
      duration_secs: duration,
      aspect_ratios: null,
      reference_aspect_ratios: null,
    },
  };
}

const FLUX_EXTEND = extendRow("flux-3-extend", { min: 4, max: 10, step: 1 });
/** One of 54 rows that list lengths instead of a range. This one only makes 7 seconds. */
const VEO_EXTEND = extendRow("fal/veo-3.1-extend", { values: [7] });

function job(partial: Partial<ProviderJob> = {}): ProviderJob {
  return {
    model: WAN_EDIT.id,
    prompt: "make it snow",
    kind: "video",
    images: [],
    videos: ["https://studio.example/clip.mp4"],
    audios: [],
    count: 1,
    ...partial,
  };
}

const MAX_NOTE = "input_video_secs not given: priced at this model's 15s maximum input";

describe("which rows are edit models", () => {
  it("needs the edit shape and an edit id; the shape alone also fits plain text-to-video", () => {
    for (const row of [WAN_EDIT, ALEPH, KLING_EDIT, FLUX_EDIT_VIDEO]) expect(isVideoEditModel(row)).toBe(true);
    // Same capabilities, but nothing in the list says they edit: the id is the only tell.
    expect(isVideoEditModel(WAN_T2V)).toBe(false);
    expect(isVideoEditModel(VEO)).toBe(false);
    // An extend row takes its clip as a reference, which the request already sends.
    expect(isVideoEditModel(FLUX_EXTEND)).toBe(false);
  });

  it("does not take an edit id with another shape, an upscaler, or the out-of-scope clip models", () => {
    expect(isVideoEditModel({ ...WAN_EDIT, capabilities: { ...WAN_EDIT.capabilities, start_image_url: true } })).toBe(
      false,
    );
    expect(isVideoEditModel(editShape("fal/topaz-edit", "variable"))).toBe(false);
    for (const id of ["fal/genjutsu-edit", "wavespeed/wan-animate-mix-edit", "pika/pikadditions-edit", "x/restyle-edit"]) {
      expect(isVideoEditModel(editShape(id))).toBe(false);
    }
  });

  it("needs each shape field stated: a row that leaves one out says nothing, so an edit id is not enough", () => {
    for (const field of ["start_image_url", "input_references", "duration_secs"] as const) {
      const caps: Record<string, unknown> = { ...WAN_EDIT.capabilities };
      delete caps[field];
      expect(isVideoEditModel({ ...WAN_EDIT, capabilities: caps as VideoRouterModel["capabilities"] })).toBe(false);
    }
    expect(isVideoEditModel({ ...WAN_EDIT, capabilities: undefined })).toBe(false);
  });

  it("flags edit models for the composer, with no aspect ratio or duration: the output follows the clip", () => {
    const controls = controlsFromVideoRouterModel(WAN_EDIT);
    expect(controls).toMatchObject({ sourceVideo: true, aspectRatios: null, duration: null, resolutions: ["720p", "1080p"] });
    expect(controlsFromVideoRouterModel(WAN_T2V)).toMatchObject({ sourceVideo: false, aspectRatios: ["16:9", "9:16"] });
  });
});

describe("edit request", () => {
  it("sends the clip as input_video_url, never as a video_url reference, with no duration or aspect", () => {
    const body = videoRouterBody(
      job({ durationSecs: 5, aspectRatio: "16:9", resolution: "720p", images: ["https://studio.example/a.png"] }),
      {},
      { edit: true },
    );
    expect(body).toEqual({
      model: "wavespeed/wan-3.0-edit",
      prompt: "make it snow",
      input_video_url: "https://studio.example/clip.mp4",
      resolution: "720p",
      input_references: [{ type: "image_url", image_url: { url: "https://studio.example/a.png" } }],
      provider: { allow_fallbacks: false },
    });
  });

  it("prices on the clip's length when Studio knows it, and only in a quote", () => {
    expect(videoRouterBody(job({ videoSecs: 6 }), {}, { edit: true, forQuote: true })).toMatchObject({
      input_video_secs: 6,
    });
    expect(videoRouterBody(job({ videoSecs: 6 }), {}, { edit: true })).not.toHaveProperty("input_video_secs");
    expect(videoRouterBody(job(), {}, { edit: true, forQuote: true })).not.toHaveProperty("input_video_secs");
  });

  it("takes exactly one clip", () => {
    expect(() => videoRouterBody(job({ videos: [] }), {}, { edit: true })).toThrow("exactly one video");
    expect(() => videoRouterBody(job({ videos: ["https://a/1.mp4", "https://a/2.mp4"] }), {}, { edit: true })).toThrow(
      "exactly one video",
    );
  });

  it("leaves every other model's body as it was", () => {
    const other = job({ model: "atlascloud/seedance-2.0", durationSecs: 5, aspectRatio: "16:9" });
    expect(videoRouterBody(other, {})).toEqual({
      model: "atlascloud/seedance-2.0",
      prompt: "make it snow",
      duration_secs: 5,
      aspect_ratio: "16:9",
      input_references: [{ type: "video_url", video_url: { url: "https://studio.example/clip.mp4" } }],
      provider: { allow_fallbacks: false },
    });
  });

  it("pins the extend request: one video_url reference, prompt, duration, and resolution", () => {
    const body = videoRouterBody(job({ model: "flux-3-extend", durationSecs: 8, resolution: "720p" }), {});
    expect(body).toEqual({
      model: "flux-3-extend",
      prompt: "make it snow",
      duration_secs: 8,
      resolution: "720p",
      input_references: [{ type: "video_url", video_url: { url: "https://studio.example/clip.mp4" } }],
      provider: { allow_fallbacks: false },
    });
  });

  it("reads the clip's length from the request only when a video is attached", () => {
    const parsed = providerJobFromBody(
      { mode: "video-to-video", model: WAN_EDIT.id, prompt: "x", videos: ["https://a/c.mp4"], video_secs: "6" },
      videoRouterProvider,
    );
    expect(parsed.ok && parsed.job.videoSecs).toBe(6);
    const none = providerJobFromBody({ mode: "text-to-video", model: "m", prompt: "x", video_secs: 6 }, videoRouterProvider);
    expect(none.ok && none.job.videoSecs).toBeUndefined();
  });
});

describe("edit quote and send", () => {
  function routerStub(handle: (path: string, body: Record<string, unknown> | null) => Response) {
    const calls: Array<{ path: string; body: Record<string, unknown> | null }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ path, body });
      if (path === "/v1/models") return Response.json({ data: [WAN_EDIT, WAN_T2V, FLUX_EXTEND] });
      return handle(path, body);
    }) as typeof fetch;
    return calls;
  }

  it("shows VideoRouter's note that a quote without the clip's length is priced at the longest clip", async () => {
    const calls = routerStub(() =>
      Response.json({ estimated_cost_usd: 1.5375, max_cost_usd: 1.5375, notes: [MAX_NOTE], request_check: {} }),
    );
    const quote = await videoRouterProvider.quote("llmr_sk_x", job(), {});
    expect(quote).toEqual({ estimateUsd: 1.5375, maxUsd: 1.5375, notes: [MAX_NOTE] });
    const sent = calls.find((call) => call.path === "/v1/pricing/estimate")?.body;
    expect(sent).toMatchObject({ input_video_url: "https://studio.example/clip.mp4" });
    expect(sent).not.toHaveProperty("input_references");
    expect(sent).not.toHaveProperty("input_video_secs");
  });

  it("keeps quotes for other models as they were: no list lookup, no estimate notes", async () => {
    const calls = routerStub(() => Response.json({ estimated_cost_usd: 0.5, notes: ["something"], request_check: {} }));
    const quote = await videoRouterProvider.quote("llmr_sk_x", job({ model: "flux-3-extend", durationSecs: 8 }), {});
    expect(quote?.notes).toEqual([]);
    expect(calls.map((call) => call.path)).toEqual(["/v1/pricing/estimate"]);
    expect(quoteFromEstimate({ estimated_cost_usd: 0.5, notes: [MAX_NOTE] }, { withNotes: true })?.notes).toEqual([
      MAX_NOTE,
    ]);
  });

  it("sends the edit body and shows a VideoRouter refusal in its own words", async () => {
    const calls = routerStub(() => Response.json({ id: "wavespeed:vid_1", status: "queued" }));
    await videoRouterProvider.enqueue("llmr_sk_x", job(), {});
    expect(calls.find((call) => call.path === "/v1/videos")?.body).toMatchObject({
      input_video_url: "https://studio.example/clip.mp4",
    });

    routerStub(() =>
      Response.json({ error: { message: "accepts at most 1 image in input_references" } }, { status: 400 }),
    );
    await expect(
      enqueueVideoRouterJobs("llmr_sk_x", job({ images: ["https://a/1.png", "https://a/2.png"] }), {}, undefined, {
        edit: true,
      }),
    ).rejects.toThrow("accepts at most 1 image in input_references");
  });
});

describe("edit, extend, and upscale models in the composer", () => {
  const controls = (row: VideoRouterModel): VideoRouterControls => controlsFromVideoRouterModel(row);
  const ids = (mode: Parameters<typeof providerModelEntries>[1]) =>
    providerModelEntries([WAN_EDIT, WAN_T2V, FLUX_EXTEND, UPSCALER].map(controls), mode).map((entry) => entry.id);

  it("offers an edit model only in Video → Video, and an upscaler nowhere", () => {
    // Extend rows keep their place in every video mode (#100 changes only edit models and upscalers).
    expect(ids("text-to-video")).toEqual([WAN_T2V.id, FLUX_EXTEND.id]);
    expect(ids("reference-to-video")).toEqual([]);
    expect(ids("video-to-video")).toEqual([WAN_EDIT.id, FLUX_EXTEND.id]);
  });

  it("asks an edit model for one clip that is always sent, and images that are cited", () => {
    const edit = providerModelControls(controls(WAN_EDIT), "video-to-video");
    expect(edit.slots).toEqual([
      { field: "input_videos", kind: "video", required: true, maxItems: 1, asArray: true },
      expect.objectContaining({ kind: "image", required: false }),
    ]);
    // Video is not a kind the prompt cites, so the only-cited-files rule never holds the clip back.
    expect(edit.mentionKinds).toEqual(["image"]);
    expect(edit).toMatchObject({ sourceVideo: true, duration: null, aspectRatios: null, resolution: ["720p", "1080p"] });
  });

  it("limits a model that lists its lengths to those lengths", () => {
    expect(controls(VEO_EXTEND)).toMatchObject({ duration: null, durationValues: [7] });
    expect(providerModelControls(controls(VEO_EXTEND), "video-to-video").duration).toEqual({
      kind: "enum",
      values: ["7"],
    });
    expect(providerModelControls(controls(FLUX_EXTEND), "video-to-video").duration).toMatchObject({
      kind: "int",
      min: 4,
      max: 10,
    });
    expect(providerModelPrice(controls(VEO_EXTEND), { duration: "5", resolution: "720p", count: 1 })?.seconds).toBe(7);
  });

  it("prices an edit model per second in the menu: the clip's length is not known there", () => {
    expect(providerModelPrice(controls(WAN_EDIT), { duration: "5", resolution: "1080p", count: 1 })).toEqual({
      usd: 0.205,
      seconds: null,
      resolution: "1080p",
      per: "second",
    });
  });
});

describe("the clip's length, from the browser to the quote", () => {
  /** A stand-in for the detached <video> the composer measures a clip with. */
  function fakeVideo(duration: number | null) {
    const node = {
      preload: "",
      muted: false,
      duration: Number.NaN,
      onloadedmetadata: null as (() => void) | null,
      onerror: null as (() => void) | null,
      removeAttribute: () => {},
      load: () => {},
      set src(_value: string) {
        queueMicrotask(() => {
          if (duration == null) node.onerror?.();
          else {
            node.duration = duration;
            node.onloadedmetadata?.();
          }
        });
      },
      get src() {
        return "";
      },
    };
    return node;
  }

  const clip = { kind: "video", preview: "blob:clip" };
  const still = { kind: "image", preview: "blob:still" };

  it("measures the attached clip and sends whole seconds rounded up, so the quote is never low", async () => {
    expect(await measureClipSeconds("blob:clip", () => fakeVideo(6.2))).toBe(6.2);
    expect(await measureClipSeconds("blob:clip", () => fakeVideo(null))).toBeNull();
    expect(clipSecsToSend(6.2)).toBe(7);
    expect(clipSecsToSend(6)).toBe(6);
    expect(clipSecsToSend(Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it("adds video_secs only for an edit model whose clip has been measured", () => {
    expect(editClipSecsField(true, [still, clip], { "blob:clip": 6.2 })).toEqual({ video_secs: 7 });
    // Not measured yet: no length, so VideoRouter prices the longest clip and says so.
    expect(editClipSecsField(true, [clip], {})).toEqual({});
    // Other models: a video reference is not a clip to price by length.
    expect(editClipSecsField(false, [clip], { "blob:clip": 6.2 })).toEqual({});
  });

  it("carries the measured length through the request to input_video_secs in the estimate", async () => {
    const seconds = await measureClipSeconds(clip.preview, () => fakeVideo(5.4));
    const field = editClipSecsField(true, [clip], seconds != null ? { [clip.preview]: seconds } : {});
    const estimates: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/models") return Response.json({ data: [WAN_EDIT] });
      estimates.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ estimated_cost_usd: 0.6, request_check: {} });
    }) as typeof fetch;
    // The composer's quote body, as JSON-encoded and parsed on the way to the Worker.
    const body = JSON.parse(
      JSON.stringify({ mode: "video-to-video", model: WAN_EDIT.id, prompt: "x", videos: ["https://a/c.mp4"], ...field }),
    ) as Record<string, unknown>;
    const parsed = providerJobFromBody(body, videoRouterProvider);
    if (!parsed.ok) throw new Error(parsed.message);
    const quote = await videoRouterProvider.quote("llmr_sk_x", parsed.job, {});
    expect(quote?.estimateUsd).toBe(0.6);
    expect(estimates[0]).toMatchObject({ input_video_url: "https://a/c.mp4", input_video_secs: 6 });
  });
});
