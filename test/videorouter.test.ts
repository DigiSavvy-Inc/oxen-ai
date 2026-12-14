import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { batchActualCost } from "../worker/job-record";
import { getProvider } from "../worker/providers";
import { providerCount, providerJobFromBody, providerJobRecord, providerJobRefCount } from "../worker/providers/job";
import {
  clearProviderKey,
  getProviderKey,
  listUserProviders,
  readProviderSettings,
  saveProviderKey,
  saveProviderSettings,
} from "../worker/providers/keys";
import {
  partialEnqueueMessage,
  providerDisplayLabel,
  ProviderPartialEnqueue,
  type ProviderJob,
} from "../worker/providers/types";
import {
  balanceFromResponse,
  controlsFromVideoRouterModel,
  downloadVideoRouterResult,
  enqueueVideoRouterJobs,
  multiplyQuote,
  pollFromVideo,
  providerRouting,
  quoteFromEstimate,
  resetVideoRouterModelCache,
  videoModelsFromList,
  videoRouterAspectRatios,
  videoRouterBody,
  videoRouterErrorText,
  videoRouterHost,
  videoRouterProvider,
  VideoRouterError,
} from "../worker/providers/videorouter";
import { summarizeProjectSpend, type SpendRow } from "../worker/project-spend";
import { TEST_SECRET, TEST_USER } from "./helpers";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetVideoRouterModelCache();
});

const SEEDANCE = {
  id: "atlascloud/seedance-2.0",
  name: "Seedance 2.0",
  type: "video",
  endpoint: "/v1/videos",
  pricing: {
    currency: "USD",
    unit: "second",
    rates: { "720p": 0.2, "480p": 0.1, "1080p": 0.4 },
    platform_fee_rate: 0.025,
  },
  capabilities: {
    start_image_url: true,
    end_image_url: true,
    keyframes: false,
    input_references: { images: 4, videos: 1, audio: 1, combined: 5 },
    generate_audio: true,
    duration_secs: { min: 4, max: 12, step: 1 },
    aspect_ratios: ["16:9", "9:16"],
    reference_aspect_ratios: null,
  },
};

function job(partial: Partial<ProviderJob> = {}): ProviderJob {
  return {
    model: "wan-3.0",
    prompt: "a fox in snow",
    kind: "video",
    images: [],
    videos: [],
    audios: [],
    count: 1,
    ...partial,
  };
}

describe("VideoRouter models", () => {
  it("keeps only video models on /v1/videos", () => {
    const list = videoModelsFromList({
      object: "list",
      data: [
        SEEDANCE,
        { id: "img", type: "image", endpoint: "/v1/images" },
        { id: "lipsync", type: "video", endpoint: "/v1/lipsync" },
        { id: "wan-3.0", type: "video", endpoint: "/v1/videos" },
        null,
      ],
    });
    expect(list.map((model) => model.id)).toEqual(["atlascloud/seedance-2.0", "wan-3.0"]);
    expect(videoModelsFromList({ error: { message: "nope" } })).toEqual([]);
  });

  it("builds composer controls from capabilities and the rate keys", () => {
    const controls = controlsFromVideoRouterModel(SEEDANCE);
    expect(controls).toMatchObject({
      modelId: "atlascloud/seedance-2.0",
      label: "Seedance 2.0",
      resolutions: ["480p", "720p", "1080p"],
      duration: { min: 4, max: 12, step: 1 },
      aspectRatios: ["16:9", "9:16"],
      generateAudio: true,
      startImage: true,
      endImage: true,
      references: { images: 4, videos: 1, audio: 1, combined: 5 },
    });
  });

  it("has no resolution choice for a flat rate and no references when there are none", () => {
    const controls = controlsFromVideoRouterModel({
      id: "wan-3.0",
      type: "video",
      endpoint: "/v1/videos",
      pricing: { rates: { "*": 0.05 } },
      capabilities: { input_references: null, duration_secs: null, aspect_ratios: null },
    });
    expect(controls.resolutions).toBeNull();
    expect(controls.duration).toBeNull();
    expect(controls.aspectRatios).toBeNull();
    expect(controls.referenceAspectRatios).toBeNull();
    expect(controls.references).toBeNull();
    expect(controls.startImage).toBe(false);
    expect(controls.rates).toEqual({ "*": 0.05 });
  });

  it("keeps auto only when the catalog lists it, for image, video, and edit rows", () => {
    expect(videoRouterAspectRatios(["16:9", "9:16"])).toEqual(["16:9", "9:16"]);
    expect(videoRouterAspectRatios(["auto", "16:9", "9:16"])).toEqual(["auto", "16:9", "9:16"]);
    expect(videoRouterAspectRatios({ values: ["1:1", "16:9"], auto: true })).toEqual(["auto", "1:1", "16:9"]);
    expect(videoRouterAspectRatios({ values: ["1:1"], auto: false })).toEqual(["1:1"]);
    expect(videoRouterAspectRatios({ values: [], auto: true })).toEqual(["auto"]);
    expect(videoRouterAspectRatios([])).toBeNull();
    expect(videoRouterAspectRatios(null)).toBeNull();
    expect(videoRouterAspectRatios({ min: 1 })).toBeNull();

    const image = controlsFromVideoRouterModel({
      id: "openai/gpt-image-2-edit",
      type: "image",
      endpoint: "/v1/images",
      pricing: { unit: "image", rates: { "1K/standard": 0.04 } },
      capabilities: { aspect_ratios: ["auto", "1:1", "16:9"] },
    });
    expect(image.aspectRatios).toEqual(["auto", "1:1", "16:9"]);

    const edit = controlsFromVideoRouterModel({
      id: "wavespeed/wan-3.0-edit",
      type: "video",
      endpoint: "/v1/videos",
      pricing: { unit: "second", rates: { "720p": 0.2 } },
      capabilities: {
        aspect_ratios: ["16:9", "9:16"],
        reference_aspect_ratios: ["auto", "16:9"],
      },
    });
    expect(edit.aspectRatios).toEqual(["16:9", "9:16"]);
    expect(edit.referenceAspectRatios).toEqual(["auto", "16:9"]);
  });
});

describe("VideoRouter job body", () => {
  it("maps a job to the request, references as typed https links", () => {
    const body = videoRouterBody(
      job({
        model: "atlascloud/seedance-2.0",
        durationSecs: 5,
        resolution: "720p",
        aspectRatio: "16:9",
        startImageUrl: "https://studio.example/api/media/a.png?sig=1",
        endImageUrl: "https://studio.example/api/media/b.png?sig=2",
        images: ["https://studio.example/api/media/c.png?sig=3"],
        videos: ["https://studio.example/api/media/d.mp4?sig=4"],
        audios: ["https://studio.example/api/media/e.mp3?sig=5"],
      }),
      {},
    );
    expect(body).toEqual({
      model: "atlascloud/seedance-2.0",
      prompt: "a fox in snow",
      duration_secs: 5,
      resolution: "720p",
      aspect_ratio: "16:9",
      start_image_url: "https://studio.example/api/media/a.png?sig=1",
      end_image_url: "https://studio.example/api/media/b.png?sig=2",
      input_references: [
        { type: "image_url", image_url: { url: "https://studio.example/api/media/c.png?sig=3" } },
        { type: "video_url", video_url: { url: "https://studio.example/api/media/d.mp4?sig=4" } },
        { type: "audio_url", audio_url: { url: "https://studio.example/api/media/e.mp3?sig=5" } },
      ],
      provider: { allow_fallbacks: false },
    });
    // No `n`, no moderation, no face fields: VideoRouter has none.
    expect(Object.keys(body)).not.toContain("n");
  });

  it("sends allow_fallbacks: false unless the user turned pricier fallback on", () => {
    expect(providerRouting({})).toEqual({ allow_fallbacks: false });
    expect(providerRouting({ allowFallbacks: false })).toEqual({ allow_fallbacks: false });
    expect(providerRouting({ allowFallbacks: true })).toEqual({ allow_fallbacks: true });
    expect(videoRouterBody(job(), { allowFallbacks: true }).provider).toEqual({ allow_fallbacks: true });
  });
});

describe("VideoRouter quote", () => {
  it("reads estimate and maximum, and says what may differ", () => {
    const quote = quoteFromEstimate({
      estimated_cost_usd: 0.99,
      max_cost_usd: 1.55,
      request_check: {
        accepted: true,
        hosts: ["atlascloud", "fal"],
        adjusted: [{ field: "duration_secs" }],
        ignored_fields: ["generate_audio"],
        unverified: [{ field: "aspect_ratio", hosts: ["fal"], reason: "unknown" }],
      },
    });
    expect(quote).toEqual({
      estimateUsd: 0.99,
      maxUsd: 1.55,
      notes: [
        "Adjusted by the host: duration_secs",
        "Ignored: generate_audio",
        "Not confirmed by the host: aspect_ratio",
      ],
    });
  });

  it("with fallback off the maximum is the estimate, and nothing to note", () => {
    const quote = quoteFromEstimate({
      estimated_cost_usd: 0.99,
      max_cost_usd: 0.99,
      request_check: { accepted: true, hosts: ["atlascloud"], adjusted: [], unverified: [] },
    });
    expect(quote).toEqual({ estimateUsd: 0.99, maxUsd: 0.99, notes: [] });
    expect(quoteFromEstimate({ estimated_cost_usd: 1 })?.maxUsd).toBe(1);
    expect(quoteFromEstimate({ error: { message: "bad" } })).toBeNull();
  });

  it("multiplies by the count for the whole press", () => {
    expect(multiplyQuote({ estimateUsd: 0.99, maxUsd: 1.55, notes: [] }, 3)).toEqual({
      estimateUsd: 2.97,
      maxUsd: 4.65,
      notes: [],
    });
  });
});

describe("VideoRouter poll", () => {
  it("maps statuses and reads the result and the real charge", () => {
    expect(pollFromVideo({ id: "v1", status: "queued" })).toMatchObject({ status: "queued", costUsd: null });
    expect(pollFromVideo({ id: "v1", status: "in_progress" }).status).toBe("running");
    // The live body is exactly { id, status, data, error, cost_usd }; the host is the id's prefix.
    const done = pollFromVideo({
      id: "toapis:tsk_vid_01",
      status: "completed",
      data: [{ url: "https://videorouter.sh/media/out.mp4" }],
      error: null,
      cost_usd: 0.018568,
    });
    expect(done).toMatchObject({
      status: "succeeded",
      resultUrl: "https://videorouter.sh/media/out.mp4",
      costUsd: 0.018568,
      error: null,
      host: "toapis",
    });
  });

  it("reads the host from the job id, then a host-prefixed model id, never from body fields", () => {
    expect(videoRouterHost("toapis:tsk_vid_01")).toBe("toapis");
    expect(videoRouterHost("toapis:tsk:vid")).toBe("toapis");
    // No prefix on the job id: the host is unknown. The model id is never used as proof.
    expect(videoRouterHost("vid_1")).toBeNull();
    expect(videoRouterHost(":odd")).toBeNull();
    expect(pollFromVideo({ id: "vid_1", status: "queued", host: "fal", provider: "fal" }).host).toBeNull();
    // A body without an id falls back to the id Studio asked about.
    expect(pollFromVideo({ status: "queued" }, "fal:abc").host).toBe("fal");
  });

  it("polls a job id with a colon, URL-encoded", async () => {
    let url = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      url = String(input);
      return new Response(JSON.stringify({ id: "toapis:tsk_vid_01", status: "in_progress", data: null, error: null }));
    }) as typeof fetch;
    const polled = await videoRouterProvider.poll("llmr_sk_x", "toapis:tsk_vid_01");
    expect(url).toBe("https://videorouter.sh/v1/videos/toapis%3Atsk_vid_01");
    expect(polled).toMatchObject({ status: "running", host: "toapis" });
  });

  it("a failed job reports its error and costs nothing (refunded)", () => {
    const failed = pollFromVideo({
      id: "v1",
      status: "failed",
      cost_usd: 0.99,
      error: { message: "Content rejected", type: "invalid_request", code: "moderation" },
    });
    expect(failed).toMatchObject({ status: "failed", costUsd: 0, error: "Content rejected" });
    expect(pollFromVideo({ status: "failed" }).error).toBe("VideoRouter generation failed");
  });

  it("throws on a 5xx so the poll path counts it, not fails the job", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "internal" } }), { status: 500 })) as unknown as typeof fetch;
    await expect(videoRouterProvider.poll("llmr_sk_x", "missing")).rejects.toBeInstanceOf(VideoRouterError);
  });

  it("reads errors in VideoRouter's shape", () => {
    expect(videoRouterErrorText({ error: { message: "unknown model", type: "x", code: "y" } }, "f")).toBe(
      "unknown model",
    );
    expect(videoRouterErrorText({ error: "flat" }, "f")).toBe("flat");
    expect(videoRouterErrorText({}, "fallback")).toBe("fallback");
  });

  it("reads the spendable balance", () => {
    expect(balanceFromResponse({ balance_usd: 20, available_usd: 14.52, held_usd: 5.48, currency: "USD" })).toBe(
      14.52,
    );
    expect(balanceFromResponse({ balance_usd: 3 })).toBe(3);
    expect(balanceFromResponse(null)).toBeNull();
  });
});

describe("VideoRouter enqueue", () => {
  it("sends one job per output, each with its own Idempotency-Key, and never the key elsewhere", async () => {
    const seen: { url: string; idempotency: string | null; auth: string | null; body: string }[] = [];
    let n = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push({
        url: String(input),
        idempotency: headers.get("Idempotency-Key"),
        auth: headers.get("Authorization"),
        body: String(init?.body),
      });
      n += 1;
      return new Response(JSON.stringify({ id: `toapis:vid_${n}`, status: "queued", data: null, error: null }), {
        status: 200,
      });
    }) as typeof fetch;
    const created = await enqueueVideoRouterJobs("llmr_sk_test", job({ count: 3 }), {});
    expect(created).toEqual([
      { jobId: "toapis:vid_1", status: "queued", host: "toapis" },
      { jobId: "toapis:vid_2", status: "queued", host: "toapis" },
      { jobId: "toapis:vid_3", status: "queued", host: "toapis" },
    ]);
    expect(seen.map((call) => call.url)).toEqual(Array(3).fill("https://videorouter.sh/v1/videos"));
    expect(new Set(seen.map((call) => call.idempotency)).size).toBe(3);
    expect(seen.every((call) => call.auth === "Bearer llmr_sk_test")).toBe(true);
    expect(JSON.parse(seen[0]!.body)).not.toHaveProperty("n");
  });

  it("caps the count at the provider maximum", async () => {
    let n = 0;
    globalThis.fetch = (async () => {
      n += 1;
      return new Response(JSON.stringify({ id: `vid_${n}`, status: "queued" }), { status: 200 });
    }) as unknown as typeof fetch;
    const created = await enqueueVideoRouterJobs("llmr_sk_test", job({ count: 9 }), {});
    expect(created).toHaveLength(4);
  });

  it("a later failure is not silent: it throws with the jobs already created and the count wanted", async () => {
    let n = 0;
    globalThis.fetch = (async () => {
      n += 1;
      if (n === 2) return new Response(JSON.stringify({ error: { message: "Insufficient balance" } }), { status: 402 });
      return new Response(JSON.stringify({ id: `vid_${n}`, status: "queued" }), { status: 200 });
    }) as unknown as typeof fetch;
    const err = await enqueueVideoRouterJobs(
      "llmr_sk_test",
      job({ count: 3, model: "atlascloud/seedance-2.0" }),
      {},
    ).catch((caught: unknown) => caught);
    expect(err).toBeInstanceOf(ProviderPartialEnqueue);
    const partial = err as ProviderPartialEnqueue;
    expect(partial.created).toEqual([{ jobId: "vid_1", status: "queued", host: null }]);
    expect(partial.wanted).toBe(3);
    expect(partial.reason).toBe("Insufficient balance");
    expect(n).toBe(2);
    expect(partialEnqueueMessage("VideoRouter", 1, 3, partial.reason)).toBe(
      "VideoRouter took 1 of 3 jobs; the rest were not sent (Insufficient balance). Only the 1 shown will run and be charged.",
    );
  });

  it("throws the router's message when nothing was created", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "unknown model" } }), { status: 400 })) as unknown as typeof fetch;
    await expect(enqueueVideoRouterJobs("llmr_sk_test", job(), {})).rejects.toThrow("unknown model");
  });

  it("downloads a result without sending any key", async () => {
    let auth: string | null = "unset";
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      auth = new Headers(init?.headers).get("Authorization");
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "video/mp4" } });
    }) as typeof fetch;
    const file = await downloadVideoRouterResult("https://cdn.videorouter.sh/out.mp4");
    expect(file.contentType).toBe("video/mp4");
    expect(file.bytes.byteLength).toBe(3);
    expect(auth).toBeNull();
  });
});

describe("provider jobs from the composer", () => {
  const provider = getProvider("videorouter");

  it("never runs chat and needs a model and a prompt", () => {
    expect(providerJobFromBody({ mode: "chat", model: "m", prompt: "p" }, provider)).toEqual({
      ok: false,
      message: "VideoRouter runs image, video, audio modes only",
    });
    expect(providerJobFromBody({ mode: "text-to-video", prompt: "p" }, provider).ok).toBe(false);
    expect(providerJobFromBody({ mode: "text-to-video", model: "m" }, provider).ok).toBe(false);
  });

  it("carries the settings, frames, and references, and clamps the count", () => {
    const parsed = providerJobFromBody(
      {
        mode: "reference-to-video",
        model: "atlascloud/seedance-2.0",
        prompt: " fox ",
        duration: "5",
        resolution: "720p",
        aspect_ratio: "16:9",
        generate_audio: true,
        first_frame: "https://s/a",
        images: ["https://s/b", "", 3],
        num_generations: 9,
      },
      provider,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.job).toMatchObject({
      prompt: "fox",
      durationSecs: 5,
      resolution: "720p",
      aspectRatio: "16:9",
      generateAudio: true,
      startImageUrl: "https://s/a",
      images: ["https://s/b"],
      count: 4,
    });
    expect(providerJobRefCount(parsed.job)).toBe(2);
    expect(providerJobRecord(parsed.job)).toMatchObject({ duration: 5, num_generations: 4, resolution: "720p" });
    expect(providerCount(undefined, provider)).toBe(1);
    expect(providerCount(0, provider)).toBe(1);
  });

  it("needs a first frame before a last frame", () => {
    expect(
      providerJobFromBody({ mode: "text-to-video", model: "m", prompt: "p", last_frame: "https://s/z" }, provider),
    ).toEqual({ ok: false, message: "A last frame needs a first frame" });
  });
});

describe("VideoRouter keys and settings", () => {
  function d1(): D1Database {
    const raw = new DatabaseSync(":memory:");
    raw.exec("PRAGMA foreign_keys = OFF");
    for (const file of ["0001_init.sql", "0035_providers.sql"]) {
      raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    return {
      prepare(sql: string) {
        return {
          bind(...args: (string | number | null)[]) {
            return {
              async first() {
                return raw.prepare(sql).get(...args) ?? null;
              },
              async all() {
                return { results: raw.prepare(sql).all(...args) };
              },
              async run() {
                const info = raw.prepare(sql).run(...args);
                return { success: true, meta: { changes: Number(info.changes) } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
  }

  it("seals the key per user, lists only hasKey, and keeps fallback off by default", async () => {
    const db = d1();
    await saveProviderKey(db, TEST_USER.id, "videorouter", "llmr_sk_secret", TEST_SECRET);
    expect(await getProviderKey(db, TEST_USER, "videorouter", TEST_SECRET)).toBe("llmr_sk_secret");
    expect(await getProviderKey(db, { ...TEST_USER, id: "someone-else" }, "videorouter", TEST_SECRET)).toBeNull();
    const listed = await listUserProviders(db, TEST_USER, TEST_SECRET);
    expect(listed.find((entry) => entry.id === "videorouter")).toMatchObject({
      hasKey: true,
      settings: {},
      canCancel: false,
      quotes: true,
      kinds: ["image", "video", "audio"],
    });
    expect(JSON.stringify(listed)).not.toContain("llmr_sk_secret");
    expect(await readProviderSettings(db, TEST_USER.id, "videorouter")).toEqual({});
  });

  it("saves the fallback setting, keeps it across a new key, and drops it with the key", async () => {
    const db = d1();
    expect(await saveProviderSettings(db, TEST_USER.id, "videorouter", { allowFallbacks: true })).toBe(false);
    await saveProviderKey(db, TEST_USER.id, "videorouter", "llmr_sk_one", TEST_SECRET);
    expect(await saveProviderSettings(db, TEST_USER.id, "videorouter", { allowFallbacks: true })).toBe(true);
    await saveProviderKey(db, TEST_USER.id, "videorouter", "llmr_sk_two", TEST_SECRET);
    expect(await readProviderSettings(db, TEST_USER.id, "videorouter")).toEqual({ allowFallbacks: true });
    expect(await getProviderKey(db, TEST_USER, "videorouter", TEST_SECRET)).toBe("llmr_sk_two");
    await clearProviderKey(db, TEST_USER.id, "videorouter");
    expect(await getProviderKey(db, TEST_USER, "videorouter", TEST_SECRET)).toBeNull();
    expect(await readProviderSettings(db, TEST_USER.id, "videorouter")).toEqual({});
  });
});

describe("provider labels", () => {
  it("names the provider, and the host when known", () => {
    expect(providerDisplayLabel("videorouter")).toBe("VideoRouter");
    expect(providerDisplayLabel("videorouter", "atlascloud")).toBe("VideoRouter · atlascloud");
    expect(providerDisplayLabel(undefined)).toBe("Oxen");
    expect(providerDisplayLabel("oxen", " ")).toBe("Oxen");
  });
});

describe("spend with real charges", () => {
  let seq = 0;
  function row(partial: Partial<SpendRow>): SpendRow {
    seq += 1;
    return {
      id: `r${seq}`,
      batch_id: "b",
      media_type: "video",
      mode: "text-to-video",
      status: "succeeded",
      created_at: Date.parse("2026-11-30T10:00:00Z") / 1000 + seq,
      cost: null,
      ...partial,
    };
  }
  const now = Date.parse("2026-11-30T20:00:00Z") / 1000;

  it("uses the batch's real charges once every output has one, else the estimate", () => {
    const measured = summarizeProjectSpend(
      [
        row({ batch_id: "vr", cost: 2.0, actual_cost: 0.9, provider: "videorouter" }),
        row({ batch_id: "vr", cost: 2.0, actual_cost: 1.02, provider: "videorouter" }),
      ],
      { now, timeZone: "UTC" },
    );
    expect(measured.total).toEqual({ usd: 1.92, jobs: 1 });
    expect(measured.actualJobs).toBe(1);
    expect(measured.providers).toEqual({ videorouter: { usd: 1.92, jobs: 1 } });

    const pending = summarizeProjectSpend(
      [
        row({ batch_id: "vr2", cost: 2.0, actual_cost: 0.9, provider: "videorouter" }),
        row({ batch_id: "vr2", cost: 2.0, actual_cost: null, provider: "videorouter", status: "running" }),
      ],
      { now, timeZone: "UTC" },
    );
    expect(pending.total).toEqual({ usd: 2, jobs: 1 });
    expect(pending.actualJobs).toBe(0);
  });

  it("keeps Oxen rows (no provider, no charge) on the estimate, as before", () => {
    const spend = summarizeProjectSpend([row({ batch_id: "ox", cost: 0.4 })], { now, timeZone: "UTC" });
    expect(spend.total).toEqual({ usd: 0.4, jobs: 1 });
    expect(spend.providers).toEqual({ oxen: { usd: 0.4, jobs: 1 } });
    expect(spend.actualJobs).toBe(0);
  });

  it("a refunded failed batch costs nothing", () => {
    const spend = summarizeProjectSpend(
      [row({ batch_id: "f", cost: 0.99, actual_cost: 0, status: "failed", provider: "videorouter" })],
      { now, timeZone: "UTC" },
    );
    expect(spend.failed).toEqual({ usd: 0, jobs: 1 });
    expect(spend.total.usd).toBe(0);
  });

  it("sums a job's charges only when all are known", () => {
    expect(batchActualCost([{ actual_cost_usd: 0.5 }, { actual_cost_usd: 0.25 }])).toBe(0.75);
    expect(batchActualCost([{ actual_cost_usd: 0.5 }, { actual_cost_usd: null }])).toBeNull();
    expect(batchActualCost([{}])).toBeNull();
  });
});
