import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { providerModelControls, providerTaskSupport } from "../src/lib/providers";
import { providerJobFromBody, providerJobRecord } from "../worker/providers/job";
import {
  controlsFromVideoRouterModel,
  videoRouterBody,
  videoRouterTasks,
  type VideoRouterModel,
} from "../worker/providers/videorouter";

const row = (id: string, videos: number | null, extra: Partial<NonNullable<VideoRouterModel["capabilities"]>> = {}) =>
  ({
    id,
    type: "video",
    endpoint: "/v1/videos",
    pricing: { unit: "second", rates: { "720p": 0.1 } },
    capabilities: {
      start_image_url: videos != null && videos > 0,
      input_references: videos == null ? null : { images: videos > 0 ? 9 : 0, videos, audio: 0, combined: 12 },
      duration_secs: { min: 4, max: 15, step: 1 },
      ...extra,
    },
  }) satisfies VideoRouterModel;

describe("which VideoRouter models take task_type", () => {
  // Every case below is a POST /pricing/estimate answer from 2026-12-07: ok, or 400 task_type_not_supported.
  it("Seedance 2.5 and HappyWan extend and edit, on every host and variant", () => {
    for (const id of [
      "fal/seedance-2.5",
      "botsmart/seedance-2.5-flash",
      "sandbase/seedance-2.5-unrestricted",
      "opensand/seedance-2-5-flash-unrestricted",
      "socheap/seedance-2.5-low",
      "toapis/seedance-2-5",
      "happywan",
      "wavespeed/happywan-prime",
    ]) {
      expect(videoRouterTasks(row(id, 10)), id).toEqual(["extend", "edit"]);
    }
  });

  it("Wan 3.0 and Seedance 2.0 edit but do not extend", () => {
    for (const id of ["wan-3.0", "fal/wan-3.0", "machgen/alibaba-wan-3.0", "fal/seedance-2.0", "socheap/seedance-2.0-official"]) {
      expect(videoRouterTasks(row(id, 3)), id).toEqual(["edit"]);
    }
  });

  it("models that refused both take none", () => {
    for (const id of [
      "wan-3.0-prime",
      "sandbase/wan-3.0-unrestricted",
      "fal/seedance-2.0-fast",
      "opensand/seedance-2-0-unrestricted",
      "fal/kling-v4.0",
      "fal/h3",
      "kie/magi-2",
    ]) {
      expect(videoRouterTasks(row(id, 3)), id).toBeNull();
    }
  });

  it("needs a video reference slot: an images-only or edit-endpoint Seedance 2.5 row takes none", () => {
    expect(videoRouterTasks(row("socheap/seedance-2.5", 0))).toBeNull();
    expect(videoRouterTasks(row("runway/seedance-2.5-flash-edit", null))).toBeNull();
    expect(controlsFromVideoRouterModel(row("fal/seedance-2.5", 10)).tasks).toEqual(["extend", "edit"]);
  });
});

describe("the task in the request", () => {
  const job = (task: string | undefined, videos: string[], mode = "video-to-video") =>
    providerJobFromBody(
      {
        mode,
        model: "fal/seedance-2.5",
        prompt: "go on",
        duration: 6,
        aspect_ratio: "16:9",
        videos,
        omni_reference_task_type: task,
      },
      { label: "VideoRouter", kinds: ["video"], maxCount: 4 },
    );

  it("extend sends task_type and the seconds to add", () => {
    const parsed = job("extend", ["https://studio.test/a.mp4"]);
    if (!parsed.ok) throw new Error(parsed.message);
    const body = videoRouterBody(parsed.job, {});
    expect(body.task_type).toBe("extend");
    expect(body.duration_secs).toBe(6);
    expect(body.aspect_ratio).toBe("16:9");
    expect(providerJobRecord(parsed.job).omni_reference_task_type).toBe("extend");
  });

  it("edit omits length and sends the aspect the catalog offered", () => {
    const parsed = job("edit", ["https://studio.test/a.mp4"]);
    if (!parsed.ok) throw new Error(parsed.message);
    const body = videoRouterBody(parsed.job, {});
    expect(body.task_type).toBe("edit");
    expect(body).not.toHaveProperty("duration_secs");
    expect(body.aspect_ratio).toBe("16:9");
    const auto = providerJobFromBody(
      {
        mode: "video-to-video",
        model: "fal/seedance-2.5",
        prompt: "go on",
        duration: 6,
        aspect_ratio: "auto",
        videos: ["https://studio.test/a.mp4"],
        omni_reference_task_type: "edit",
      },
      { label: "VideoRouter", kinds: ["video"], maxCount: 4 },
    );
    if (!auto.ok) throw new Error(auto.message);
    expect(videoRouterBody(auto.job, {}).aspect_ratio).toBe("auto");
    expect(videoRouterBody(auto.job, {})).not.toHaveProperty("duration_secs");
  });

  it("auto sends no task_type, so the model keeps its own default", () => {
    const parsed = job("auto", ["https://studio.test/a.mp4"]);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(videoRouterBody(parsed.job, {})).not.toHaveProperty("task_type");
  });

  it("refuses extend with images or audio: the host rejects it minutes after queueing, though the estimate passes", () => {
    // Live job 1b588ebf (2026-12-07): atlascloud/happywan, 1 video + 3 images + 2 audio →
    // "InvalidParameter: extend only supports reference_video" after 21 minutes.
    const withExtras = (extra: Record<string, unknown>) =>
      providerJobFromBody(
        {
          mode: "reference-to-video",
          model: "atlascloud/happywan",
          prompt: "go on",
          videos: ["https://studio.test/a.mp4"],
          omni_reference_task_type: "extend",
          ...extra,
        },
        { label: "VideoRouter", kinds: ["video"], maxCount: 4 },
      );
    const refused = { ok: false, message: "Extend video takes only the clip: remove the images and audio" };
    expect(withExtras({ images: ["https://studio.test/face.png"] })).toEqual(refused);
    expect(withExtras({ audios: ["https://studio.test/voice.mp3"] })).toEqual(refused);
    expect(withExtras({}).ok).toBe(true);
    // Edit was not refused for extras, so it keeps them.
    expect(withExtras({ omni_reference_task_type: "edit", images: ["https://studio.test/face.png"] }).ok).toBe(true);
  });

  it("refuses edit or extend without exactly one video, before anything is priced or sent", () => {
    expect(job("extend", [], "reference-to-video")).toEqual({
      ok: false,
      message: "Extend video needs exactly one reference video",
    });
    expect(job("edit", ["https://a/1.mp4", "https://a/2.mp4"])).toEqual({
      ok: false,
      message: "Edit video needs exactly one reference video",
    });
  });
});

describe("Task first in the composer", () => {
  it("lists task_type models, and extend-only rows, under Extend", () => {
    const seedance = controlsFromVideoRouterModel(row("fal/seedance-2.5", 10));
    const wan = controlsFromVideoRouterModel(row("fal/wan-3.0", 5));
    const flux = controlsFromVideoRouterModel(
      row("fal/flux-3-extend", null, {
        start_image_url: false,
        input_references: { images: 0, videos: 1, audio: 0, combined: 1 },
      }),
    );
    const motion = controlsFromVideoRouterModel(
      row("atlascloud/kling-v3.0-motion-control-pro", null, {
        start_image_url: false,
        input_references: { images: 0, videos: 1, audio: 0, combined: 1 },
      }),
    );
    expect(providerTaskSupport(seedance, "extend")).toBe("task");
    expect(providerTaskSupport(wan, "extend")).toBeNull();
    expect(providerTaskSupport(wan, "edit")).toBe("task");
    // flux-3-extend is itself the extend: it takes the clip and needs no task_type.
    expect(providerTaskSupport(flux, "extend")).toBe("model");
    expect(providerTaskSupport(motion, "extend")).toBeNull();
  });

  it("Edit shows Length as Auto on a model that edits", () => {
    const controls = providerModelControls(controlsFromVideoRouterModel(row("fal/seedance-2.5", 10)), "video-to-video");
    expect(controls.durationLock).toEqual({ value: "", tasks: ["edit"] });
  });

  it("the composer sends the task only to models that take task_type, and the menu follows the task", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/vrTaskSupport === "task"\) payload\.omni_reference_task_type = vrTask/);
    expect(app).toMatch(/if \(vrTaskSupport === "task"\) body\.omni_reference_task_type = vrTask/);
    expect(app).toMatch(/providerTaskSupport\(entry, vrTask\)/);
  });
});
