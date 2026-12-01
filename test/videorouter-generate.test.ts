import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../worker/auth";
import { app } from "../worker/index";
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

  it("a full run has no warning", async () => {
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
