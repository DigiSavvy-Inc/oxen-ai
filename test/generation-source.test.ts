import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../worker/auth";
import { createToken } from "../worker/api-tokens";
import { encryptSecret } from "../worker/crypto";
import { acceptClientNote } from "../worker/generation-source";
import { resetGenerationSourceSchemaCheck } from "../worker/generation-source-store";
import { app } from "../worker/index";
import { resetModelDetailCache } from "../worker/oxen";
import type { Env } from "../worker/types";
import { createEnv, createMockR2, TEST_SECRET } from "./helpers";

/**
 * #97: every generation says where it came from. A browser run is "web"; a token run is "api" with
 * the token's id and name at the time, so the library can tell an agent's output from Alex's own.
 */

const ORIGIN = "https://studio.digisavvy.dev";
const USER = "u1";
const SESSION = "session-u1";
const PROFILE = "profile-1";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetModelDetailCache();
  resetGenerationSourceSchemaCheck();
});

type Row = Record<string, unknown>;
type Args = (string | number | null)[];

function wrap(raw: DatabaseSync): D1Database {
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
  return {
    prepare(sql: string) {
      return { ...statement(sql, []), bind: (...args: Args) => statement(sql, args) };
    },
    async batch(statements: { run: () => Promise<unknown> }[]) {
      const out = [];
      for (const stmt of statements) out.push(await stmt.run());
      return out;
    },
  } as unknown as D1Database;
}

const migrations = () =>
  readdirSync(new URL("../migrations", import.meta.url))
    .filter((name) => name.endsWith(".sql"))
    .sort();

function applyMigrations(raw: DatabaseSync, files: string[]) {
  for (const file of files) raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
}

/** A real SQLite database with every migration, or every one before #97's. */
async function openDb(options: { beforeSource?: boolean } = {}) {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = OFF");
  applyMigrations(
    raw,
    migrations().filter((name) => !(options.beforeSource && name >= "0036")),
  );
  const now = Math.floor(Date.now() / 1000);
  const { ciphertext, iv } = await encryptSecret("sk-user", TEST_SECRET);
  raw
    .prepare(
      `INSERT INTO users (id, github_id, login, name, oxen_key_ciphertext, oxen_key_iv, created_at, updated_at)
       VALUES (?, 4242, 'ada', 'Ada', ?, ?, 1, 1)`,
    )
    .run(USER, ciphertext, iv);
  raw
    .prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at, org_checked_at) VALUES (?, ?, ?, ?, ?)`)
    .run(SESSION, USER, now + 3600, now, now);
  raw
    .prepare(`INSERT INTO profiles (id, user_id, name, created_at, updated_at) VALUES (?, ?, 'Personal', 1, 1)`)
    .run(PROFILE, USER);
  raw
    .prepare(
      `INSERT INTO user_settings (user_id, default_model_by_mode, last_params, history_page_size, active_profile_id, updated_at)
       VALUES (?, '{}', '{}', 12, ?, 1)`,
    )
    .run(USER, PROFILE);
  const db = wrap(raw);
  return { raw, db, env: createEnv({ DB: db, MEDIA: createMockR2().bucket, GITHUB_ADMINS: "4242" }) as Env };
}

/** A priced image model on a fake Oxen queue that answers one job per requested output. */
function fakeOxen(price: number | null = 0.25) {
  const queued: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://hub.oxen.ai/api/ai/models/img-model") {
      return Response.json({
        id: "img-model",
        request_schema: { type: "object", required: ["prompt"], properties: { prompt: { type: "string" } } },
        ...(price == null ? {} : { pricing: { method: "per_image", cost_per_image: price } }),
      });
    }
    if (url === "https://hub.oxen.ai/api/ai/queue" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { num_generations?: number };
      queued.push(body);
      const count = body.num_generations ?? 1;
      return Response.json({
        generations: Array.from({ length: count }, (_, index) => ({
          generation_id: `ox-${queued.length}-${index}`,
          status: "queued",
        })),
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return queued;
}

function call(env: Env, path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  return app.request(
    `${ORIGIN}${path}`,
    { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) },
    env,
  );
}

const cookie = { Cookie: `${SESSION_COOKIE}=${SESSION}` };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function newToken(db: D1Database, name = "Claude Code") {
  const made = await createToken(db, USER, { name, dailyCapUsd: 50 });
  if ("error" in made) throw new Error(made.error);
  return { token: made.token, id: made.item.id };
}

type GenJson = {
  id: string;
  source: string;
  sourceTokenId: string | null;
  sourceTokenName: string | null;
  clientNote: string | null;
};

async function generate(env: Env, headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const res = await call(env, "/api/generate", {
    method: "POST",
    headers,
    body: { mode: "text-to-image", model: "img-model", prompt: "a red cube", num_generations: 1, ...extra },
  });
  return { res, body: (await res.json()) as { generations?: GenJson[]; error?: string } };
}

async function library(env: Env, query = "") {
  const res = await call(env, `/api/generations?scope=library${query}`, { headers: cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as { generations: GenJson[]; sourceTokens: { id: string; name: string }[] };
}

const sourceRows = (raw: DatabaseSync) =>
  raw.prepare(`SELECT id, source, api_token_id, api_token_name, client_note FROM generations ORDER BY id`).all() as Row[];

describe("where a generation came from", () => {
  it("records a browser run as web, with no token", async () => {
    const { raw, env } = await openDb();
    fakeOxen();
    const { res, body } = await generate(env, cookie);
    expect(res.status).toBe(200);
    expect(body.generations?.[0]).toMatchObject({
      source: "web",
      sourceTokenId: null,
      sourceTokenName: null,
      clientNote: null,
    });
    expect(sourceRows(raw)).toEqual([
      expect.objectContaining({ source: "web", api_token_id: null, api_token_name: null, client_note: null }),
    ]);
  });

  it("records a token run as api, with the token's id and its name at the time", async () => {
    const { raw, db, env } = await openDb();
    fakeOxen();
    const { token, id } = await newToken(db);
    const { res, body } = await generate(env, bearer(token));
    expect(res.status).toBe(200);
    expect(body.generations?.[0]).toMatchObject({ source: "api", sourceTokenId: id, sourceTokenName: "Claude Code" });
    expect(sourceRows(raw)).toEqual([
      expect.objectContaining({ source: "api", api_token_id: id, api_token_name: "Claude Code" }),
    ]);
    // Renaming the token later does not rewrite what the run recorded.
    raw.prepare(`UPDATE api_tokens SET name = 'Renamed'`).run();
    const listed = await library(env);
    expect(listed.generations[0]).toMatchObject({ source: "api", sourceTokenName: "Claude Code" });
  });

  it("ignores a source, token, or note the client sends on a browser run", async () => {
    const { raw, env } = await openDb();
    fakeOxen();
    const { res, body } = await generate(env, cookie, {
      source: "api",
      api_token_id: "forged",
      api_token_name: "Claude Code",
      sourceTokenName: "Claude Code",
      client_note: "not stored for the browser",
    });
    expect(res.status).toBe(200);
    expect(body.generations?.[0]).toMatchObject({ source: "web", sourceTokenName: null, clientNote: null });
    expect(sourceRows(raw)).toEqual([
      expect.objectContaining({ source: "web", api_token_id: null, api_token_name: null, client_note: null }),
    ]);
  });

  it("keeps a token run as api even when the body claims web", async () => {
    const { raw, db, env } = await openDb();
    fakeOxen();
    const { token } = await newToken(db);
    const { res } = await generate(env, bearer(token), { source: "web", api_token_name: "Someone else" });
    expect(res.status).toBe(200);
    expect(sourceRows(raw)).toEqual([expect.objectContaining({ source: "api", api_token_name: "Claude Code" })]);
  });

  it("gives every output of one request the same source", async () => {
    const { raw, db, env } = await openDb();
    fakeOxen();
    const { token, id } = await newToken(db);
    const { res, body } = await generate(env, bearer(token), { num_generations: 3, client_note: "shot 14" });
    expect(res.status).toBe(200);
    expect(body.generations).toHaveLength(3);
    const rows = sourceRows(raw);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ source: "api", api_token_id: id, api_token_name: "Claude Code", client_note: "shot 14" });
    }
  });
});

describe("client_note", () => {
  it("is trimmed to one plain line, stored, and returned on generate, the list, and one generation", async () => {
    const { raw, db, env } = await openDb();
    fakeOxen();
    const { token } = await newToken(db);
    const { res, body } = await generate(env, bearer(token), {
      client_note: "   The Sponsor,\n shot 14\textension  ",
    });
    expect(res.status).toBe(200);
    expect(body.generations?.[0]?.clientNote).toBe("The Sponsor, shot 14 extension");
    expect(sourceRows(raw)[0]).toMatchObject({ client_note: "The Sponsor, shot 14 extension" });

    expect((await library(env)).generations[0]?.clientNote).toBe("The Sponsor, shot 14 extension");

    // A finished row is not polled, so GET /api/generations/:id answers from D1.
    raw.prepare(`UPDATE generations SET status = 'failed'`).run();
    const id = body.generations![0]!.id;
    const one = await call(env, `/api/generations/${id}`, { headers: bearer(token) });
    expect(((await one.json()) as { generation: GenJson }).generation).toMatchObject({
      source: "api",
      sourceTokenName: "Claude Code",
      clientNote: "The Sponsor, shot 14 extension",
    });
  });

  it("refuses a note over 120 characters, or one that is not text, before anything is queued", async () => {
    const { raw, db, env } = await openDb();
    const queued = fakeOxen();
    const { token } = await newToken(db);
    const long = await generate(env, bearer(token), { client_note: "x".repeat(121) });
    expect(long.res.status).toBe(400);
    expect(long.body.error).toBe("client_note is 120 characters at most");
    const wrong = await generate(env, bearer(token), { client_note: 14 });
    expect(wrong.res.status).toBe(400);
    expect(queued).toHaveLength(0);
    expect(raw.prepare(`SELECT * FROM api_token_spend`).all()).toEqual([]);
    // Exactly 120 is fine; a blank note is no note.
    expect((await generate(env, bearer(token), { client_note: "y".repeat(120) })).res.status).toBe(200);
    expect((await generate(env, bearer(token), { client_note: "   " })).body.generations?.[0]?.clientNote).toBeNull();
  });

  it("counts characters, not UTF-16 units", () => {
    expect(acceptClientNote("🎬".repeat(120))).toEqual({ note: "🎬".repeat(120) });
    expect(acceptClientNote("🎬".repeat(121))).toEqual({ error: "client_note is 120 characters at most" });
    expect(acceptClientNote(undefined)).toEqual({ note: null });
  });
});

describe("library source filter", () => {
  async function mixed() {
    const opened = await openDb();
    fakeOxen();
    const claude = await newToken(opened.db, "Claude Code");
    const render = await newToken(opened.db, "Render agent");
    expect((await generate(opened.env, cookie, { prompt: "web run" })).res.status).toBe(200);
    expect((await generate(opened.env, bearer(claude.token), { prompt: "claude run" })).res.status).toBe(200);
    expect((await generate(opened.env, bearer(render.token), { prompt: "render run" })).res.status).toBe(200);
    return { ...opened, claude, render };
  }
  it("lists all, web only, API only, and one token's runs", async () => {
    const { env, claude, render } = await mixed();
    const all = await library(env);
    expect(all.generations.map((item) => item.source).sort()).toEqual(["api", "api", "web"]);
    expect((await library(env, "&source=web")).generations.map((item) => item.source)).toEqual(["web"]);
    expect((await library(env, "&source=api")).generations.map((item) => item.source)).toEqual(["api", "api"]);
    const one = await library(env, `&source=api&token=${claude.id}`);
    expect(one.generations.map((item) => item.sourceTokenName)).toEqual(["Claude Code"]);
    // The token choice lists every token that made a run, newest first.
    expect(all.sourceTokens.map((token) => token.id).sort()).toEqual([claude.id, render.id].sort());
    // A token id without the API filter changes nothing; an unknown source is all.
    expect((await library(env, `&token=${claude.id}`)).generations).toHaveLength(3);
    expect((await library(env, "&source=robot")).generations).toHaveLength(3);
  });

  it("filters the same way for a token reading its owner's library", async () => {
    const { env, claude } = await mixed();
    const res = await call(env, "/api/generations?scope=library&source=web", { headers: bearer(claude.token) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { generations: GenJson[] };
    expect(body.generations.map((item) => item.source)).toEqual(["web"]);
  });
});

describe("migration 0036", () => {
  it("leaves every existing row as a web run", async () => {
    const { raw } = await openDb({ beforeSource: true });
    raw
      .prepare(
        `INSERT INTO generations (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type, created_at, updated_at)
         VALUES ('old-1', ?, 'ox-old', 'text-to-image', 'img-model', 'before', 'succeeded', 'image', 1, 1)`,
      )
      .run(USER);
    applyMigrations(raw, migrations().filter((name) => name >= "0036"));
    expect(sourceRows(raw)).toEqual([
      { id: "old-1", source: "web", api_token_id: null, api_token_name: null, client_note: null },
    ]);
  });

  it("must be applied first: generate refuses before queueing anything, so no run is stored without its source", async () => {
    const { raw, db, env } = await openDb({ beforeSource: true });
    const queued = fakeOxen();
    const { token } = await newToken(db);
    for (const headers of [bearer(token), cookie]) {
      const { res, body } = await generate(env, headers, { client_note: "early" });
      expect(res.status).toBe(503);
      expect(body.error).toMatch(/migration 0036/);
    }
    expect(queued).toEqual([]);
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM generations`).get()).toEqual({ n: 0 });
  });

  it("lists rows from before it is applied as web runs", async () => {
    const { raw, env } = await openDb({ beforeSource: true });
    raw
      .prepare(
        `INSERT INTO generations (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type, profile_id, created_at, updated_at)
         VALUES ('old-1', ?, 'ox-old', 'text-to-image', 'img-model', 'before', 'failed', 'image', ?, 1, 1)`,
      )
      .run(USER, PROFILE);
    const listed = await library(env);
    expect(listed.generations.map((item) => item.source)).toEqual(["web"]);
    expect(listed.sourceTokens).toEqual([]);
  });

  it("is checked until it is applied, then generate writes the source with the row", async () => {
    const { raw, db, env } = await openDb({ beforeSource: true });
    fakeOxen();
    const { token, id } = await newToken(db);
    expect((await generate(env, bearer(token))).res.status).toBe(503);
    applyMigrations(raw, migrations().filter((name) => name >= "0036"));
    expect((await generate(env, bearer(token), { client_note: "after" })).res.status).toBe(200);
    expect(sourceRows(raw)).toEqual([
      expect.objectContaining({ source: "api", api_token_id: id, api_token_name: "Claude Code", client_note: "after" }),
    ]);
  });
});

describe("GET /api/models/:id/estimate", () => {
  it("prices a run without queueing it, the way a token's cap prices it", async () => {
    const { db, env } = await openDb();
    const queued = fakeOxen(0.25);
    const { token } = await newToken(db);
    const res = await call(env, "/api/models/img-model/estimate?count=3", { headers: bearer(token) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ model: "img-model", priced: true, amountUsd: 0.75, settings: { count: 3 } });
    // Count is held to 1–4, as on generate.
    const many = await call(env, "/api/models/img-model/estimate?count=9", { headers: cookie });
    expect(await many.json()).toMatchObject({ amountUsd: 1, settings: { count: 4 } });
    expect(queued).toHaveLength(0);
  });

  it("says when Studio cannot price the model", async () => {
    const { env } = await openDb();
    fakeOxen(null);
    const res = await call(env, "/api/models/img-model/estimate", { headers: cookie });
    expect(await res.json()).toMatchObject({ priced: false, amountUsd: null });
  });
});

describe("project jobs", () => {
  it("say which token ran a job", async () => {
    const { raw, db, env } = await openDb();
    fakeOxen();
    raw
      .prepare(`INSERT INTO projects (id, user_id, profile_id, name, created_at, updated_at) VALUES ('p1', ?, ?, 'Film', 1, 1)`)
      .run(USER, PROFILE);
    const { token } = await newToken(db);
    expect((await generate(env, bearer(token), { project_id: "p1", client_note: "shot 14" })).res.status).toBe(200);
    const res = await call(env, "/api/projects/p1/jobs", { headers: cookie });
    const { jobs } = (await res.json()) as { jobs: GenJson[] };
    expect(jobs[0]).toMatchObject({ source: "api", sourceTokenName: "Claude Code", clientNote: "shot 14" });
  });
});
