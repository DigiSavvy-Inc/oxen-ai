import { describe, expect, it } from "vitest";
import { providerDurationControl, providerModelControls, providerModelPrice } from "../src/lib/providers";
import { providerJobFromBody, providerJobRecord } from "../worker/providers/job";
import { controlsFromVideoRouterModel, videoRouterBody, type VideoRouterModel } from "../worker/providers/videorouter";

// Rows as GET /v1/models listed them on 2026-12-09: only Seedance on atlascloud and fal carry `auto`.
const row = (id: string, auto: boolean) =>
  ({
    id,
    type: "video",
    endpoint: "/v1/videos",
    pricing: { unit: "second", rates: { "480p": 0.2205 } },
    capabilities: {
      input_references: { images: 30, videos: 10, audio: 10, combined: 50 },
      duration_secs: { min: 4, max: 30, step: 1, ...(auto ? { auto: true } : {}) },
    },
  }) satisfies VideoRouterModel;

const parse = (body: Record<string, unknown>) =>
  providerJobFromBody(
    { mode: "text-to-video", model: "fal/seedance-2.5", prompt: "a barista pulls a shot", ...body },
    { label: "VideoRouter", kinds: ["video"], maxCount: 4 },
  );

describe("Auto length on VideoRouter", () => {
  it("offers Auto only on rows the list marks, and still starts at the shortest so nothing holds 30 s by accident", () => {
    const auto = providerModelControls(controlsFromVideoRouterModel(row("fal/seedance-2.5", true)));
    expect(auto.duration).toMatchObject({ kind: "enum", defaultValue: "4" });
    if (auto.duration?.kind !== "enum") throw new Error("expected a list");
    expect(auto.duration.values[0]).toBe("auto");
    expect(auto.duration.values.slice(1)).toEqual(Array.from({ length: 27 }, (_, i) => String(i + 4)));

    // toapis answered "can't choose the length itself"; its row has no flag and keeps the number field.
    expect(providerModelControls(controlsFromVideoRouterModel(row("toapis/seedance-2-5", false))).duration).toEqual({
      kind: "int",
      min: 4,
      max: 30,
      step: 1,
    });
    expect(providerDurationControl(null)).toBeNull();
  });

  it('sends duration_secs "auto" and records it, instead of the 4 s default a missing length gets', () => {
    const parsed = parse({ duration: "auto" });
    if (!parsed.ok) throw new Error(parsed.message);
    expect(videoRouterBody(parsed.job, {}).duration_secs).toBe("auto");
    expect(providerJobRecord(parsed.job).duration).toBe("auto");

    const fixed = parse({ duration: "6" });
    if (!fixed.ok) throw new Error(fixed.message);
    expect(videoRouterBody(fixed.job, {}).duration_secs).toBe(6);
  });

  it("refuses Auto with a reference video, which VideoRouter rejects; Edit ignores it since the clip sets the length", () => {
    const withVideo = parse({ mode: "reference-to-video", duration: "auto", videos: ["https://studio.test/a.mp4"] });
    expect(withVideo).toMatchObject({ ok: false, message: expect.stringContaining("reference video") });

    const edit = parse({
      mode: "video-to-video",
      duration: "auto",
      videos: ["https://studio.test/a.mp4"],
      omni_reference_task_type: "edit",
    });
    if (!edit.ok) throw new Error(edit.message);
    expect(videoRouterBody(edit.job, {})).not.toHaveProperty("duration_secs");
  });

  it("the menu prices Auto at the longest clip, the amount VideoRouter holds", () => {
    const controls = controlsFromVideoRouterModel(row("fal/seedance-2.5", true));
    expect(providerModelPrice(controls, { duration: "auto", resolution: "480p", count: 1 })?.seconds).toBe(30);
    expect(providerModelPrice(controls, { duration: "6", resolution: "480p", count: 1 })?.seconds).toBe(6);
  });
});
