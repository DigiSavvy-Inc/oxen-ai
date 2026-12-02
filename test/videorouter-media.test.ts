import { afterEach, describe, expect, it } from "vitest";
import { inlineJobId, INLINE_LOST_MS, pollInline, type ProviderJob } from "../worker/providers/types";
import {
  audioRouterBody,
  controlsFromVideoRouterModel,
  decodeImageBase64,
  IMAGE_MAX_WAIT_SEC,
  imageRouterBody,
  multiplyQuote,
  pollFromImage,
  quoteFromEstimate,
  resetVideoRouterModelCache,
  runVideoRouterAudio,
  runVideoRouterImage,
  studioModelsFromList,
  videoRouterProvider,
  VideoRouterError,
} from "../worker/providers/videorouter";

// VideoRouter images and audio (#94). These calls answer in the same request, cost money the
// moment they run, and come back as links, base64, or raw bytes; each case below is one way a
// paid result could be lost or mispriced.

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetVideoRouterModelCache();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PNG_B64 = btoa(String.fromCharCode(...PNG));

function job(partial: Partial<ProviderJob> = {}): ProviderJob {
  return { model: "img-model", prompt: "a fox", kind: "image", images: [], videos: [], audios: [], count: 1, ...partial };
}

const LIST = {
  data: [
    { id: "vid", type: "video", endpoint: "/v1/videos" },
    { id: "img", type: "image", endpoint: "/v1/images", pricing: { unit: "image", rates: { "1K": 0.04, "2K": 0.08 } } },
    { id: "tts", type: "speech", endpoint: "/v1/audio/speech", pricing: { unit: "1m_characters", rates: { "*": 30 } } },
    { id: "song", type: "music", endpoint: "/v1/audio/music", pricing: { unit: "song", rates: { "*": 0.5 } } },
    { id: "boom", type: "sfx", endpoint: "/v1/audio/sfx", pricing: { unit: "second", rates: { "*": 0.02 } } },
    { id: "chat", type: "chat", endpoint: "/v1/chat/completions" },
    { id: "odd", type: "image", endpoint: "/v1/videos" },
  ],
};

describe("VideoRouter image and audio models", () => {
  it("lists each runnable type on its own endpoint and drops the rest", () => {
    expect(studioModelsFromList(LIST).map((model) => model.id)).toEqual(["vid", "img", "tts", "song", "boom"]);
  });

  it("gives image models their rate-card resolutions and audio models no controls", () => {
    const [, img, tts] = studioModelsFromList(LIST).map(controlsFromVideoRouterModel);
    expect(img).toMatchObject({ kind: "image", unit: "image", resolutions: ["1K", "2K"], references: null, duration: null });
    expect(tts).toMatchObject({ kind: "speech", unit: "1m_characters", resolutions: null, aspectRatios: null });
  });
});

describe("VideoRouter image and audio bodies", () => {
  it("asks for one image, waits briefly, and hands off instead of falling back", () => {
    const body = imageRouterBody(
      job({ images: ["https://studio.example/a.png"], resolution: "2K", count: 3 }),
      { allowFallbacks: true },
    );
    expect(body).toEqual({
      model: "img-model",
      prompt: "a fox",
      n: 1,
      resolution: "2K",
      input_references: [{ type: "image_url", image_url: { url: "https://studio.example/a.png" } }],
      max_wait_sec: IMAGE_MAX_WAIT_SEC,
      on_timeout: "handoff",
      provider: { allow_fallbacks: true },
    });
    // A quote prices the image, not how long Studio waits for it.
    const quoted = imageRouterBody(job(), {}, { forQuote: true });
    expect(quoted).not.toHaveProperty("max_wait_sec");
    expect(quoted).not.toHaveProperty("on_timeout");
    expect(quoted.provider).toEqual({ allow_fallbacks: false });
  });

  it("reads speech from `input` with its voice, and music and sound from `prompt`", () => {
    expect(audioRouterBody("speech", job({ prompt: " hello ", voice: " nova " }), {})).toEqual({
      model: "img-model",
      input: "hello",
      voice: "nova",
      provider: { allow_fallbacks: false },
    });
    expect(audioRouterBody("music", job(), {})).toEqual({
      model: "img-model",
      prompt: "a fox",
      provider: { allow_fallbacks: false },
    });
  });
});

describe("quotes that settle after the job", () => {
  it("keeps a null estimate as a quote with no price, and says why", () => {
    const quote = quoteFromEstimate({ estimated_cost_usd: null, notes: "Token-billed; settled at cost." });
    expect(quote).toEqual({ estimateUsd: null, maxUsd: null, notes: ["Token-billed; settled at cost"] });
    expect(multiplyQuote(quote!, 3)).toEqual({ estimateUsd: null, maxUsd: null, notes: quote!.notes });
  });

  it("is no quote at all when the answer has no estimate field", () => {
    expect(quoteFromEstimate({ request_check: {} })).toBeNull();
  });

  it("prices an audio model with the body its endpoint reads", async () => {
    const sent: Record<string, unknown>[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/models")) return Response.json(LIST);
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ estimated_cost_usd: 0.003, max_cost_usd: 0.003 });
    }) as typeof fetch;
    const quote = await videoRouterProvider.quote(
      "llmr_sk_x",
      job({ kind: "audio", model: "tts", prompt: "Hi there", voice: "nova" }),
      {},
    );
    expect(quote?.estimateUsd).toBe(0.003);
    expect(sent[0]).toMatchObject({ model: "tts", input: "Hi there", voice: "nova" });
  });
});

describe("image results", () => {
  it("reads a finished link, a base64 file, a job still working, and a failed job", () => {
    expect(pollFromImage(200, { data: [{ url: "https://cdn/x.png" }], usage: { cost: 0.041 } }, "fal:1")).toMatchObject({
      status: "succeeded",
      resultUrl: "https://cdn/x.png",
      costUsd: 0.041,
      host: "fal",
    });
    const b64 = pollFromImage(200, { data: [{ b64_json: PNG_B64 }], usage: { cost: "0.02" } }, "fal:1");
    expect(b64.status).toBe("succeeded");
    expect(b64.resultUrl).toBeNull();
    expect(b64.file?.contentType).toBe("image/png");
    expect(b64.costUsd).toBe(0.02);
    expect(pollFromImage(202, { id: "fal:1" }, "fal:1").status).toBe("running");
    // 502 is a failed job, and VideoRouter does not charge for it.
    expect(pollFromImage(502, { error: { message: "nsfw" } }, "fal:1")).toMatchObject({
      status: "failed",
      costUsd: 0,
      error: "nsfw",
    });
  });

  it("decodes base64 with or without a data: prefix", () => {
    expect(new Uint8Array(decodeImageBase64(PNG_B64).bytes)).toEqual(PNG);
    expect(new Uint8Array(decodeImageBase64(`data:image/png;base64,${PNG_B64}`).bytes)).toEqual(PNG);
  });
});

describe("inline calls in flight", () => {
  it("leaves the row alone while the call runs, and calls it lost much later", () => {
    const started = 1_700_000_000_000;
    const id = inlineJobId(started, "abc");
    expect(pollInline(id, "VideoRouter", started + 60_000)).toMatchObject({ status: "running", unchanged: true });
    const lost = pollInline(id, "VideoRouter", started + INLINE_LOST_MS + 1);
    expect(lost.status).toBe("failed");
    expect(lost.unchanged).toBeUndefined();
    expect(lost.error).toContain("may still have charged");
  });

  it("polls a placeholder without calling VideoRouter", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return Response.json({});
    }) as typeof fetch;
    const poll = await videoRouterProvider.poll("llmr_sk_x", inlineJobId(), { kind: "image" });
    expect(poll.unchanged).toBe(true);
    expect(calls).toBe(0);
  });

  it("polls a handed-off image at /images/{job}", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return Response.json({ error: { message: "upstream failed" } }, { status: 502 });
    }) as typeof fetch;
    const poll = await videoRouterProvider.poll("llmr_sk_x", "fal:job 1", { kind: "image" });
    expect(urls).toEqual(["https://videorouter.sh/v1/images/fal%3Ajob%201"]);
    expect(poll).toMatchObject({ status: "failed", costUsd: 0 });
  });
});

describe("running an image", () => {
  it("downloads a finished link without the key and records the charge", async () => {
    const seen: { url: string; auth: string | null; idem: string | null }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seen.push({ url, auth: headers.get("authorization"), idem: headers.get("idempotency-key") });
      if (url.endsWith("/v1/images")) {
        return Response.json({ id: "fal:img_1", data: [{ url: "https://cdn.example/out.png" }], usage: { cost: 0.041 } });
      }
      return new Response(PNG, { headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const out = await runVideoRouterImage("llmr_sk_x", job(), {}, "row-1");
    expect(out).toMatchObject({ status: "succeeded", costUsd: 0.041, resultUrl: "https://cdn.example/out.png", host: "fal" });
    expect(out.status === "succeeded" && out.file?.contentType).toBe("image/png");
    expect(seen[0]).toMatchObject({ auth: "Bearer llmr_sk_x", idem: "row-1" });
    expect(seen[1]).toMatchObject({ url: "https://cdn.example/out.png", auth: null });
  });

  it("keeps the link when the download fails, so the paid image is archived later", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/v1/images")) {
        return Response.json({ data: [{ url: "https://cdn.example/out.png" }], usage: { cost: 0.04 } });
      }
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    const out = await runVideoRouterImage("llmr_sk_x", job(), {}, "row-1");
    expect(out).toMatchObject({ status: "succeeded", file: null, resultUrl: "https://cdn.example/out.png" });
  });

  it("follows a 202 handoff by its job id", async () => {
    globalThis.fetch = (async () => Response.json({ id: "fal:img_9", status: "processing" }, { status: 202 })) as typeof fetch;
    expect(await runVideoRouterImage("llmr_sk_x", job(), {}, "row-1")).toEqual({
      status: "running",
      jobId: "fal:img_9",
      host: "fal",
    });
  });

  it("passes VideoRouter's own refusal along", async () => {
    globalThis.fetch = (async () =>
      Response.json({ error: { message: "Insufficient balance" } }, { status: 402 })) as typeof fetch;
    await expect(runVideoRouterImage("llmr_sk_x", job(), {}, "row-1")).rejects.toThrow("Insufficient balance");
  });
});

describe("running audio", () => {
  it("keeps the raw bytes and their type; no charge is in the body", async () => {
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } })) as typeof fetch;
    const out = await runVideoRouterAudio("llmr_sk_x", "music", job({ kind: "audio" }), {}, "row-1");
    expect(out).toMatchObject({ status: "succeeded", costUsd: null, jobId: null });
    expect(out.status === "succeeded" && out.file?.bytes.byteLength).toBe(3);
  });

  it("does not send a speech job without a voice", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(new Uint8Array([1]));
    }) as typeof fetch;
    await expect(runVideoRouterAudio("llmr_sk_x", "speech", job({ kind: "audio" }), {}, "row-1")).rejects.toBeInstanceOf(
      VideoRouterError,
    );
    expect(calls).toBe(0);
  });

  it("treats a JSON answer as VideoRouter's error, not as audio", async () => {
    globalThis.fetch = (async () => Response.json({ error: { message: "voice not found" } })) as typeof fetch;
    await expect(
      runVideoRouterAudio("llmr_sk_x", "speech", job({ kind: "audio", voice: "x" }), {}, "row-1"),
    ).rejects.toThrow("voice not found");
  });
});
