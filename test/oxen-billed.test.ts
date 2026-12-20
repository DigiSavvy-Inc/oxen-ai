import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../worker/auth";
import { encryptSecret } from "../worker/crypto";
import { extractOxenCost, getGenerationDetails } from "../worker/oxen";
import { oxenChargedUsd, oxenPollFromRemote } from "../worker/providers/oxen";
import { app } from "../worker/index";
import type { Env } from "../worker/types";
import { createEnv, createMockR2, TEST_SECRET } from "./helpers";

const ORIGIN = "https://studio.digisavvy.dev";
const USER = "u1";
const GITHUB_ID = 4242;
const SESSION = "session-u1";
const PROFILE = "profile-1";
const GEN = "gen-ox-1";
const OXEN_JOB = "ox-job-1";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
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

async function setup(opts: { status?: string; cost?: number | null; studioCost?: number } = {}) {
  const { db, raw } = openDb();
  const sealed = await encryptSecret("oxen-secret", TEST_SECRET);
  raw
    .prepare(`UPDATE users SET oxen_key_ciphertext = ?, oxen_key_iv = ? WHERE id = ?`)
    .run(sealed.ciphertext, sealed.iv, USER);
  const now = Math.floor(Date.now() / 1000);
  raw
    .prepare(
      `INSERT INTO generations (
         id, user_id, oxen_generation_id, provider, mode, model, prompt, status, media_type,
         result_url, result_key, params_json, error_message, batch_id, profile_id,
         actual_cost_usd, created_at, updated_at
       ) VALUES (?, ?, ?, 'oxen', 'text-to-image', 'flux', 'a cube', ?, 'image', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    )
    .run(
      GEN,
      USER,
      OXEN_JOB,
      opts.status ?? "succeeded",
      "https://hub.oxen.ai/api/repos/result.png",
      "u/u1/results/gen-ox-1.png",
      JSON.stringify({ studio_cost: opts.studioCost ?? 0.99 }),
      GEN,
      PROFILE,
      opts.cost ?? null,
      now - 20,
      now - 10,
    );
  const env: Env = createEnv({ DB: db, MEDIA: createMockR2().bucket, GITHUB_ADMINS: String(GITHUB_ID) });
  return { env, raw };
}

function getGeneration(env: Env) {
  return app.request(
    `${ORIGIN}/api/generations/${GEN}`,
    { headers: { Cookie: `${SESSION_COOKIE}=${SESSION}` } },
    env,
  );
}

describe("Oxen billed amount", () => {
  it("reads the charged cost from generation details, including the envelope", () => {
    expect(extractOxenCost({ cost: "0.184" })).toBe(0.184);
    expect(extractOxenCost({ generation: { cost: "0.05" } })).toBe(0.05);
    expect(extractOxenCost({ cost: 0 })).toBe(0);
    expect(extractOxenCost({ cost: null })).toBeNull();
    expect(extractOxenCost({ status: "succeeded" })).toBeNull();
    expect(oxenPollFromRemote({ status: "processing" }).costUsd).toBeNull();
  });

  it("asks the details endpoint when the queue poll has no cost", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === `https://hub.oxen.ai/api/ai/generations/${OXEN_JOB}`) {
        return Response.json({ generation: { generation_id: OXEN_JOB, status: "succeeded", cost: "0.184" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
    expect(await oxenChargedUsd("oxen-secret", OXEN_JOB, { status: "succeeded" })).toBe(0.184);
    expect(calls).toEqual([`https://hub.oxen.ai/api/ai/generations/${OXEN_JOB}`]);
    const details = await getGenerationDetails("oxen-secret", OXEN_JOB);
    expect(details.cost).toBe("0.184");
  });

  it("records Oxen's real charge on an existing finished result, not the estimate", async () => {
    const { env, raw } = await setup({ studioCost: 0.99 });
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/estimate")) throw new Error("must not invent a price from the estimate");
      if (url === `https://hub.oxen.ai/api/ai/generations/${OXEN_JOB}`) {
        return Response.json({
          generation: { generation_id: OXEN_JOB, status: "succeeded", cost: "0.184" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await getGeneration(env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null } };
    expect(body.generation.actualCostUsd).toBe(0.184);
    expect(raw.prepare(`SELECT actual_cost_usd FROM generations WHERE id = ?`).get(GEN)).toEqual({
      actual_cost_usd: 0.184,
    });
    expect(calls.some((url) => url.includes("/queue/"))).toBe(false);
    expect(calls).toContain(`https://hub.oxen.ai/api/ai/generations/${OXEN_JOB}`);
  });

  it("leaves the charge unknown when Oxen has not reported one", async () => {
    const { env, raw } = await setup({ studioCost: 0.99 });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `https://hub.oxen.ai/api/ai/generations/${OXEN_JOB}`) {
        return Response.json({ generation: { generation_id: OXEN_JOB, status: "succeeded", cost: null } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;

    const res = await getGeneration(env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generation: { actualCostUsd: number | null } };
    expect(body.generation.actualCostUsd).toBeNull();
    expect(raw.prepare(`SELECT actual_cost_usd FROM generations WHERE id = ?`).get(GEN)).toEqual({
      actual_cost_usd: null,
    });
  });
});
