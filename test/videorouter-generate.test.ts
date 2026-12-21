import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../worker/auth";
import { app, InlineRunner } from "../worker/index";
import { saveProviderKey } from "../worker/providers/keys";
import { resetVideoRouterModelCache } from "../worker/providers/videorouter";
import type { Env } from "../worker/types";
import { createEnv, createMockR2, TEST_SECRET } from "./helpers";

// /api/generate on VideoRouter (#92): a job is never sent without a quote, and a run where only some
// of the wanted jobs were created says so instead of quietly returning fewer.

const ORIGIN = "https://studio.digisavvy.dev";
const USER = "u1";
const GITHUB_ID = 4242;
const SESSION = "session-u1";
const PROFILE = "profile-1";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetVideoRouterModelCache();
});

type Row = Record<string, unknown>;

function openDb() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = OFF");
  const files = readdirSync(new URL("../migrations", import.meta.url))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  const now = Math.floor(Date.now() / 1000);
  raw
    .prepare(`INSERT INTO users (id, github_id, login, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)`)
    .run(USER, GITHUB_ID, "ada", "Ada");
  raw
    .prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at, org_checked_at) VALUES (?, ?, ?, ?, ?)`)
    .run(SESSION, USER, now + 3600, now, now);
  raw
    .prepare(`INSERT INTO profiles (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(PROFILE, USER, "Personal", 1, 1);
  raw
    .prepare(
      `INSERT INTO user_settings (user_id, default_model_by_mode, last_params, history_page_size, active_profile_id, updated_at)
       VALUES (?, '{}', '{}', 12, ?, 1)`,
    )
    .run(USER, PROFILE);
  type Args = (string | number | null)[];
  const statement = (sql: string, args: Args) => ({
    async first() {
      return (raw.prepare(sql).get(...args) as Row | undefined) ?? null;
    },
    async all() {
      return { results: raw.prepare(sql).all(...args) };
    },
    async run() {
      const info = raw.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(info.changes) } };
    },
  });
  const db = {
    prepare(sql: string) {
      return { ...statement(sql, []), bind: (...args: Args) => statement(sql, args) };
    },
    async batch(statements: { run: () => Promise<unknown> }[]) {
      const out = [];
      for (const stmt of statements) out.push(await stmt.run());
      return out;
    },
  } as unknown as D1Database;
  return { db, raw };
}

async function setup() {
  const { db, raw } = openDb();
  await saveProviderKey(db, USER, "videorouter", "llmr_sk_test", TEST_SECRET);
  const env: Env = createEnv({ DB: db, MEDIA: createMockR2().bucket, GITHUB_ADMINS: String(GITHUB_ID) });
  return { env, raw };
}

function generate(env: Env, count: number) {
  return app.request(
    `${ORIGIN}/api/generate`,
    {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE}=${SESSION}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "videorouter",
        mode: "text-to-video",
        model: "toapis/doubao-seedance-1-0-pro-fast",
        prompt: "a fox in snow",
        duration: 2,
        resolution: "480p",
        num_generations: count,
      }),
    },
    env,
  );
}

const ESTIMATE = {
  estimated_cost_usd: 0.013061,
  max_cost_usd: 0.013061,
  request_check: { accepted: true, hosts: ["toapis"], adjusted: [], ignored_fields: [], unverified: [] },
};

describe("/api/generate on VideoRouter", () => {
  it("sends nothing when VideoRouter cannot price the job", async () => {
    const { env, raw } = await setup();
    const created: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) {
        return Response.json({ error: { message: "estimator down" } }, { status: 503 });
      }
      if (url.endsWith("/videos")) created.push(url);
      return Response.json({ id: "toapis:vid_1", status: "queued", data: null, error: null });
    }) as typeof fetch;

    const res = await generate(env, 1);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain("could not price this job");
    expect(created).toHaveLength(0);
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM generations`).get()).toEqual({ n: 0 });
  });

  it("records the jobs that were created and warns when a later one fails", async () => {
    const { env, raw } = await setup();
    let posts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(ESTIMATE);
      if (url.endsWith("/videos")) {
        posts += 1;
        if (posts === 2) return Response.json({ error: { message: "Insufficient balance" } }, { status: 402 });
        return Response.json({ id: `toapis:vid_${posts}`, status: "queued", data: null, error: null });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await generate(env, 3);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      generations: Array<{ provider: string; providerHost: string | null; oxenGenerationId: string }>;
      quote: { estimateUsd: number } | null;
      warning?: string;
    };
    expect(posts).toBe(2);
    expect(body.generations).toHaveLength(1);
    expect(body.generations[0]).toMatchObject({
      provider: "videorouter",
      providerHost: "toapis",
      oxenGenerationId: "toapis:vid_1",
    });
    expect(body.warning).toBe(
      "VideoRouter took 1 of 3 jobs; the rest were not sent (Insufficient balance). Only the 1 shown will run and be charged.",
    );
    // The recorded estimate covers the one job that exists, not the three asked for.
    expect(body.quote?.estimateUsd).toBeCloseTo(0.013, 3);
    const row = raw.prepare(`SELECT provider, params_json FROM generations`).get() as Row;
    expect(row.provider).toBe("videorouter");
    expect(JSON.parse(String(row.params_json))).toMatchObject({ studio_host: "toapis" });
  });

  it("a full run has no warning (video)", async () => {
    const { env } = await setup();
    let posts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(ESTIMATE);
      posts += 1;
      return Response.json({ id: `toapis:vid_${posts}`, status: "queued", data: null, error: null });
    }) as typeof fetch;

    const res = await generate(env, 2);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generations: unknown[]; warning?: string };
    expect(body.generations).toHaveLength(2);
    expect(body.warning).toBeUndefined();
  });
});

// Images and audio (#94) answer in the same request. Every row is on record before the call is
// paid for, the file lands in the user's R2, and the real charge is kept when VideoRouter says it.

function post(env: Env, body: Record<string, unknown>) {
  return app.request(
    `${ORIGIN}/api/generate`,
    {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE}=${SESSION}`, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "videorouter", ...body }),
    },
    env,
  );
}

const PNG_B64 = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 1, 2, 3));
const IMAGE_QUOTE = { estimated_cost_usd: 0.04, max_cost_usd: 0.04, request_check: { accepted: true } };

type GenJson = {
  id: string;
  status: string;
  resultKey: string | null;
  actualCostUsd: number | null;
  oxenGenerationId: string;
};

async function setupWithMedia() {
  const { db, raw } = openDb();
  await saveProviderKey(db, USER, "videorouter", "llmr_sk_test", TEST_SECRET);
  const media = createMockR2();
  const env: Env = createEnv({ DB: db, MEDIA: media.bucket, GITHUB_ADMINS: String(GITHUB_ID) });
  return { env, raw, store: media.store };
}

describe("/api/generate for VideoRouter images and audio", () => {
  it("saves a finished image to R2 with its real charge", async () => {
    const { env, raw, store } = await setupWithMedia();
    const keys: (string | null)[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      if (url.endsWith("/v1/images")) {
        keys.push(new Headers(init?.headers).get("idempotency-key"));
        // usage.cost is before the fee; the header is the real charge.
        return Response.json(
          { id: "fal:img_1", data: [{ b64_json: PNG_B64, url: null, media_type: "image/png" }], usage: { cost: 0.0461 } },
          { headers: { "x-llmrouter-cost-usd": "0.047253" } },
        );
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox", num_generations: 2 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generations: GenJson[]; quote: { estimateUsd: number } };
    expect(body.generations).toHaveLength(2);
    for (const gen of body.generations) {
      expect(gen).toMatchObject({ status: "succeeded", actualCostUsd: 0.047253, oxenGenerationId: "fal:img_1" });
      expect(gen.resultKey).toMatch(/^u\/u1\/results\//);
    }
    // One Idempotency-Key per output, never shared.
    expect(new Set(keys).size).toBe(2);
    expect(body.quote.estimateUsd).toBeCloseTo(0.08, 4);
    expect([...store.keys()].filter((key) => key.includes("/results/"))).toHaveLength(2);
    const rows = raw.prepare(`SELECT batch_id, media_type, params_json FROM generations`).all() as Row[];
    expect(new Set(rows.map((row) => row.batch_id)).size).toBe(1);
    expect(rows.every((row) => row.media_type === "image")).toBe(true);
    expect(JSON.parse(String(rows[0]!.params_json))).toMatchObject({ studio_cost: 0.08 });
  });

  it("follows a slow image on the poll path after the handoff", async () => {
    const { env, raw } = await setupWithMedia();
    let polled = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      if (url.endsWith("/v1/images")) return Response.json({ id: "fal:img_9", status: "processing" }, { status: 202 });
      if (url.endsWith("/v1/images/fal%3Aimg_9")) {
        polled = true;
        return Response.json(
          { data: [{ b64_json: PNG_B64 }], usage: { cost: 0.0488 } },
          { headers: { "x-llmrouter-cost-usd": "0.05" } },
        );
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    const [gen] = ((await res.json()) as { generations: GenJson[] }).generations;
    expect(gen).toMatchObject({ status: "running", oxenGenerationId: "fal:img_9" });

    const poll = await app.request(
      `${ORIGIN}/api/generations/${gen!.id}`,
      { headers: { Cookie: `${SESSION_COOKIE}=${SESSION}` } },
      env,
    );
    const after = ((await poll.json()) as { generation: GenJson }).generation;
    expect(polled).toBe(true);
    expect(after).toMatchObject({ status: "succeeded", actualCostUsd: 0.05 });
    expect(after.resultKey).toMatch(/^u\/u1\/results\//);
    expect(raw.prepare(`SELECT result_key FROM generations`).get()).toMatchObject({ result_key: after.resultKey });
  });

  it("runs a speech job with its voice and keeps the quote as the estimate", async () => {
    const { env, raw } = await setupWithMedia();
    const sent: Record<string, unknown>[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/models")) {
        return Response.json({ data: [{ id: "tts", type: "speech", endpoint: "/v1/audio/speech" }] });
      }
      if (url.endsWith("/pricing/estimate")) return Response.json({ estimated_cost_usd: 0.002 });
      if (url.endsWith("/v1/audio/speech")) {
        sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-audio", model: "tts", prompt: "Hello", voice: "nova" });
    expect(res.status).toBe(200);
    const [gen] = ((await res.json()) as { generations: GenJson[] }).generations;
    expect(gen).toMatchObject({ status: "succeeded", actualCostUsd: null });
    expect(sent[0]).toMatchObject({ model: "tts", input: "Hello", voice: "nova" });
    const row = raw.prepare(`SELECT media_type, params_json FROM generations`).get() as Row;
    expect(row.media_type).toBe("audio");
    expect(JSON.parse(String(row.params_json))).toMatchObject({ studio_cost: 0.002, voice: "nova" });
  });

  it("runs a job priced only after it finishes, with no estimate on record", async () => {
    const { env, raw } = await setupWithMedia();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) {
        return Response.json({ estimated_cost_usd: null, notes: "Token-billed; settled at cost" });
      }
      // No charge header: usage.cost plus the 2.5% fee.
      return Response.json({ data: [{ b64_json: PNG_B64 }], usage: { cost: 0.0123 } });
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generations: GenJson[]; quote: { estimateUsd: number | null } };
    expect(body.quote.estimateUsd).toBeNull();
    expect(body.generations[0]).toMatchObject({ status: "succeeded" });
    expect(body.generations[0]!.actualCostUsd).toBeCloseTo(0.0123 * 1.025, 6);
    const params = JSON.parse(String((raw.prepare(`SELECT params_json FROM generations`).get() as Row).params_json));
    expect(params).not.toHaveProperty("studio_cost");
  });

  it("keeps the outputs that were made, fails the refused one at $0, and prices only what was made", async () => {
    const { env, raw } = await setupWithMedia();
    let posts = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      posts += 1;
      if (posts === 2) return Response.json({ error: { message: "Insufficient balance" } }, { status: 402 });
      return Response.json({ data: [{ b64_json: PNG_B64 }], usage: { cost: 0.04 } });
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox", num_generations: 3 });
    const body = (await res.json()) as { generations: GenJson[]; warning?: string };
    expect(body.generations).toHaveLength(3);
    expect(body.warning).toBeUndefined();
    const rows = raw.prepare(`SELECT status, error_message, actual_cost_usd, params_json FROM generations`).all() as Row[];
    expect(rows.filter((row) => row.status === "succeeded")).toHaveLength(2);
    // The refused output stays on record in VideoRouter's own words, charged nothing.
    expect(rows.filter((row) => row.status === "failed")).toEqual([
      expect.objectContaining({ error_message: "Insufficient balance", actual_cost_usd: 0 }),
    ]);
    for (const row of rows) expect(JSON.parse(String(row.params_json)).studio_cost).toBeCloseTo(0.08, 4);
  });

  it("says why on the job when every output is refused", async () => {
    const { env, raw } = await setupWithMedia();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      return Response.json({ error: { message: "Insufficient balance" } }, { status: 402 });
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    expect(res.status).toBe(200);
    expect(raw.prepare(`SELECT status, error_message, actual_cost_usd FROM generations`).get()).toEqual({
      status: "failed",
      error_message: "Insufficient balance",
      actual_cost_usd: 0,
    });
  });

  it("keeps a row that got no answer at all, and says it may have run", async () => {
    const { env, raw } = await setupWithMedia();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      throw new TypeError("network down");
    }) as typeof fetch;

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    expect(res.status).toBe(200);
    const row = raw.prepare(`SELECT status, error_message FROM generations`).get() as Row;
    expect(row.status).toBe("failed");
    expect(String(row.error_message)).toContain("cannot tell whether this job was charged");
  });

  it("needs an image in Image → Image", async () => {
    const { env } = await setupWithMedia();
    const res = await post(env, { mode: "image-to-image", model: "img", prompt: "a fox" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Add an image for this mode");
  });
});

/** A Durable Object state with in-memory storage, for the inline runner. */
function fakeRunner(env: Env) {
  const store = new Map<string, unknown>();
  let alarmAt: number | null = null;
  const state = {
    storage: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => {
        store.set(key, structuredClone(value));
      },
      setAlarm: async (at: number) => {
        alarmAt = at;
      },
      deleteAll: async () => {
        store.clear();
      },
    },
  };
  const runner = new InlineRunner(state as unknown as DurableObjectState, env);
  const namespace = {
    newUniqueId: () => ({}),
    get: () => ({ fetch: (url: string, init?: RequestInit) => runner.fetch(new Request(url, init)) }),
  };
  env.INLINE_RUNNER = namespace as unknown as DurableObjectNamespace;
  return { runner, store, alarmAt: () => alarmAt };
}

describe("the inline runner keeps paid results when the page goes away", () => {
  function imageFetch(counter: { posts: number }) {
    return (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      if (url.endsWith("/v1/images")) {
        counter.posts += 1;
        return Response.json({ data: [{ b64_json: PNG_B64 }] }, { headers: { "x-llmrouter-cost-usd": "0.041" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
  }

  it("answers before VideoRouter is called, and the alarm makes and saves the file", async () => {
    const { env, raw } = await setupWithMedia();
    const { runner, alarmAt } = fakeRunner(env);
    const counter = { posts: 0 };
    globalThis.fetch = imageFetch(counter);

    const res = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    expect(res.status).toBe(200);
    const [gen] = ((await res.json()) as { generations: GenJson[] }).generations;
    // The browser's request only records the job; nothing paid has run yet.
    expect(gen).toMatchObject({ status: "running" });
    expect(gen!.oxenGenerationId).toMatch(/^inline-/);
    expect(counter.posts).toBe(0);
    expect(alarmAt()).not.toBeNull();

    await runner.alarm();
    expect(counter.posts).toBe(1);
    const row = raw.prepare(`SELECT status, result_key, actual_cost_usd FROM generations`).get() as Row;
    expect(row).toMatchObject({ status: "succeeded", actual_cost_usd: 0.041 });
    expect(String(row.result_key)).toMatch(/^u\/u1\/results\//);

    // The batch is gone once it is done: another alarm sends nothing.
    await runner.alarm();
    expect(counter.posts).toBe(1);
  });

  it("never sends a paid call twice when the alarm is retried after it started", async () => {
    const { env, raw } = await setupWithMedia();
    const { runner, store } = fakeRunner(env);
    const counter = { posts: 0 };
    globalThis.fetch = imageFetch(counter);

    await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    // The object restarted after marking the batch started, mid-call.
    store.set("started", true);
    await runner.alarm();
    expect(counter.posts).toBe(0);
    const row = raw.prepare(`SELECT status, error_message FROM generations`).get() as Row;
    expect(row.status).toBe("failed");
    expect(String(row.error_message)).toContain("may still have charged");
  });

  it("keeps a polled base64 image running when R2 fails, and saves it on the next poll", async () => {
    const { env, raw } = await setupWithMedia();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pricing/estimate")) return Response.json(IMAGE_QUOTE);
      if (url.endsWith("/v1/images")) return Response.json({ id: "fal:img_7" }, { status: 202 });
      if (url.endsWith("/v1/images/fal%3Aimg_7")) {
        return Response.json({ data: [{ b64_json: PNG_B64 }] }, { headers: { "x-llmrouter-cost-usd": "0.03" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
    const created = await post(env, { mode: "text-to-image", model: "img", prompt: "a fox" });
    const [gen] = ((await created.json()) as { generations: GenJson[] }).generations;

    const put = env.MEDIA.put.bind(env.MEDIA);
    env.MEDIA.put = (async () => {
      throw new Error("R2 down");
    }) as typeof env.MEDIA.put;
    const pollOnce = async () => {
      const res = await app.request(
        `${ORIGIN}/api/generations/${gen!.id}`,
        { headers: { Cookie: `${SESSION_COOKIE}=${SESSION}` } },
        env,
      );
      return ((await res.json()) as { generation: GenJson }).generation;
    };
    // Not saved, so not done: the row stays running and the file is fetched again.
    expect(await pollOnce()).toMatchObject({ status: "running", resultKey: null });
    expect(raw.prepare(`SELECT status, result_key FROM generations`).get()).toEqual({ status: "running", result_key: null });

    env.MEDIA.put = put;
    const after = await pollOnce();
    expect(after).toMatchObject({ status: "succeeded", actualCostUsd: 0.03 });
    expect(after.resultKey).toMatch(/^u\/u1\/results\//);
  });
});

describe("VideoRouter video charge after the file is saved", () => {
  const VIDEO = "gen-vr-video";
  const IMAGE = "gen-vr-image";
  const JOB = "fal:vid_cost";

  async function insertFinished(
    raw: DatabaseSync,
    row: {
      id: string;
      jobId: string;
      media: "video" | "image";
      mode: string;
      cost: number | null;
      status?: string;
    },
  ) {
    const now = Math.floor(Date.now() / 1000);
    raw
      .prepare(
        `INSERT INTO generations (
           id, user_id, oxen_generation_id, provider, mode, model, prompt, status, media_type,
           result_url, result_key, params_json, error_message, batch_id, profile_id,
           actual_cost_usd, created_at, updated_at
         ) VALUES (?, ?, ?, 'videorouter', ?, 'kling', 'a lift', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        USER,
        row.jobId,
        row.mode,
        row.status ?? "succeeded",
        row.media,
        "https://cdn.example/out",
        `u/u1/results/${row.id}`,
        JSON.stringify({ studio_cost: 1.55, studio_cost_max: 1.55 }),
        row.id,
        PROFILE,
        row.cost,
        now - 30,
        now - 20,
      );
  }

  function openOne(env: Env, id: string) {
    return app.request(
      `${ORIGIN}/api/generations/${id}`,
      { headers: { Cookie: `${SESSION_COOKIE}=${SESSION}` } },
      env,
    );
  }

  it("stores cost_usd from a later read and does not copy the quote", async () => {
    const { env, raw } = await setup();
    await insertFinished(raw, { id: VIDEO, jobId: JOB, media: "video", mode: "image-to-video", cost: null });
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/pricing/estimate")) throw new Error("must not invent a price from the quote");
      if (url === `https://videorouter.sh/v1/videos/${encodeURIComponent(JOB)}`) {
        return Response.json({
          id: JOB,
          status: "completed",
          data: [{ url: "https://cdn.example/out.mp4" }],
          cost_usd: 0.018568,
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await openOne(env, VIDEO);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null; status: string } };
    expect(body.generation.status).toBe("succeeded");
    expect(body.generation.actualCostUsd).toBe(0.018568);
    expect(raw.prepare(`SELECT actual_cost_usd, error_message FROM generations WHERE id = ?`).get(VIDEO)).toEqual({
      actual_cost_usd: 0.018568,
      error_message: null,
    });
    expect(calls).toEqual([`https://videorouter.sh/v1/videos/${encodeURIComponent(JOB)}`]);
  });

  it("leaves the charge unknown when the finished video still has no cost_usd", async () => {
    const { env, raw } = await setup();
    await insertFinished(raw, { id: VIDEO, jobId: JOB, media: "video", mode: "image-to-video", cost: null });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `https://videorouter.sh/v1/videos/${encodeURIComponent(JOB)}`) {
        return Response.json({
          id: JOB,
          status: "completed",
          data: [{ url: "https://cdn.example/out.mp4" }],
          error: null,
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await openOne(env, VIDEO);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null } };
    expect(body.generation.actualCostUsd).toBeNull();
    expect(raw.prepare(`SELECT actual_cost_usd FROM generations WHERE id = ?`).get(VIDEO)).toEqual({
      actual_cost_usd: null,
    });
  });

  it("keeps a VideoRouter image charge and does not ask the video job", async () => {
    const { env, raw } = await setup();
    await insertFinished(raw, { id: IMAGE, jobId: "fal:img_kept", media: "image", mode: "text-to-image", cost: 0.041 });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${String(input)}`);
    }) as typeof fetch;

    const res = await openOne(env, IMAGE);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null } };
    expect(body.generation.actualCostUsd).toBe(0.041);
    expect(raw.prepare(`SELECT actual_cost_usd FROM generations WHERE id = ?`).get(IMAGE)).toEqual({
      actual_cost_usd: 0.041,
    });
  });

  it("keeps a video charge that was already stored", async () => {
    const { env, raw } = await setup();
    await insertFinished(raw, { id: VIDEO, jobId: JOB, media: "video", mode: "image-to-video", cost: 0.5 });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      throw new Error(`unexpected fetch ${String(input)}`);
    }) as typeof fetch;

    const res = await openOne(env, VIDEO);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null } };
    expect(body.generation.actualCostUsd).toBe(0.5);
  });
});
