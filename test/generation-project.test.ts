import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../worker/auth";
import { app } from "../worker/index";
import { BULK_DELETE_MAX_IDS } from "../worker/library";
import { loadProjectSpend } from "../worker/project-jobs";
import { createEnv, createMockR2 } from "./helpers";

const ORIGIN = "https://studio.digisavvy.dev";
const USER = "u1";
const OTHER_USER = "u2";
const SESSION = "session-u1";
const PROFILE = "profile-1";
const OTHER_PROFILE = "profile-2";

type Row = Record<string, unknown>;

/** A real SQLite database with every migration, one signed-in user on PROFILE, and two projects. */
function openDb() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = OFF");
  const files = readdirSync(new URL("../migrations", import.meta.url))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const insertUser = raw.prepare(
    `INSERT INTO users (id, github_id, login, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)`,
  );
  insertUser.run(USER, 4242, "ada", "Ada");
  insertUser.run(OTHER_USER, 5151, "grace", "Grace");
  raw
    .prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at, org_checked_at) VALUES (?, ?, ?, ?, ?)`)
    .run(SESSION, USER, now + 3600, now, now);
  const insertProfile = raw.prepare(
    `INSERT INTO profiles (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)`,
  );
  insertProfile.run(PROFILE, USER, "Personal");
  insertProfile.run(OTHER_PROFILE, USER, "Work");
  raw
    .prepare(
      `INSERT INTO user_settings (user_id, default_model_by_mode, last_params, history_page_size, active_profile_id, updated_at)
       VALUES (?, '{}', '{}', 12, ?, 1)`,
    )
    .run(USER, PROFILE);
  const insertProject = raw.prepare(
    `INSERT INTO projects (id, user_id, profile_id, name, prompt, created_at, updated_at) VALUES (?, ?, ?, ?, 'keep me', 1, 1)`,
  );
  insertProject.run("proj-a", USER, PROFILE, "The Sponsor");
  insertProject.run("proj-b", USER, PROFILE, "Sportscapades");
  insertProject.run("proj-work", USER, OTHER_PROFILE, "Work only");
  insertProject.run("proj-theirs", OTHER_USER, null, "Not yours");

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
  const env = createEnv({ DB: db, MEDIA: createMockR2().bucket });
  return { raw, db, env };
}

/** One run of `size` outputs that each carry the batch's estimate, as the composer stores it. */
function insertRun(
  raw: DatabaseSync,
  run: { batch: string; size: number; cost: number; project?: string | null; user?: string; profile?: string },
) {
  const statement = raw.prepare(
    `INSERT INTO generations (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type,
       params_json, batch_id, profile_id, project_id, created_at, updated_at)
     VALUES (?, ?, ?, 'text-to-image', 'm', 'p', 'succeeded', 'image', ?, ?, ?, ?, ?, ?)`,
  );
  for (let index = 0; index < run.size; index += 1) {
    statement.run(
      `${run.batch}-${index}`,
      run.user ?? USER,
      `ox-${run.batch}-${index}`,
      JSON.stringify({ studio_cost: run.cost }),
      run.batch,
      run.profile ?? PROFILE,
      run.project ?? null,
      1_800_000_000 + index,
      1_800_000_000 + index,
    );
  }
}

function projectOf(raw: DatabaseSync, id: string): unknown {
  return (raw.prepare(`SELECT project_id FROM generations WHERE id = ?`).get(id) as Row).project_id;
}

function assign(env: ReturnType<typeof createEnv>, body: unknown) {
  return app.request(
    `${ORIGIN}/api/generations/project`,
    {
      method: "POST",
      headers: { Cookie: `${SESSION_COOKIE}=${SESSION}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    env,
  );
}

async function spendUsd(db: D1Database, projectId: string): Promise<number> {
  return (await loadProjectSpend(db, USER, projectId, { now: 1_800_000_100 })).total.usd;
}

describe("POST /api/generations/project", () => {
  it("requires a session", async () => {
    const { env } = openDb();
    const res = await app.request(
      `${ORIGIN}/api/generations/project`,
      { method: "POST", body: JSON.stringify({ ids: ["a"], projectId: "proj-a" }) },
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects a bad id list or a project id that is neither an id nor null", async () => {
    const { env } = openDb();
    const tooMany = Array.from({ length: BULK_DELETE_MAX_IDS + 1 }, (_, i) => `id-${i}`);
    for (const body of [{ projectId: "proj-a" }, { ids: [], projectId: "proj-a" }, { ids: tooMany, projectId: "proj-a" }]) {
      expect((await assign(env, body)).status).toBe(400);
    }
    // A missing projectId must not read as "remove from project".
    expect((await assign(env, { ids: ["a"] })).status).toBe(400);
    expect((await assign(env, { ids: ["a"], projectId: 7 })).status).toBe(400);
  });

  it("moves the whole run when one output is picked, so the batch's cost is never split", async () => {
    const { raw, db, env } = openDb();
    insertRun(raw, { batch: "run", size: 4, cost: 0.4 });
    insertRun(raw, { batch: "alone", size: 1, cost: 0.1 });

    const res = await assign(env, { ids: ["run-2"], projectId: "proj-a" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ projectId: "proj-a", assigned: 4, outputs: 4, batches: ["run"], skipped: [] });
    for (let index = 0; index < 4; index += 1) expect(projectOf(raw, `run-${index}`)).toBe("proj-a");
    expect(projectOf(raw, "alone-0")).toBeNull();
    // Counted once, not once per output.
    expect(await spendUsd(db, "proj-a")).toBe(0.4);
  });

  it("reassigns from one project to another, and the spend follows", async () => {
    const { raw, db, env } = openDb();
    insertRun(raw, { batch: "run", size: 2, cost: 0.5, project: "proj-a" });
    insertRun(raw, { batch: "stay", size: 1, cost: 0.25, project: "proj-a" });
    expect(await spendUsd(db, "proj-a")).toBe(0.75);

    const res = await assign(env, { ids: ["run-0"], projectId: "proj-b" });
    expect(await res.json()).toMatchObject({ assigned: 2, outputs: 2, batches: ["run"] });
    expect(await spendUsd(db, "proj-a")).toBe(0.25);
    expect(await spendUsd(db, "proj-b")).toBe(0.5);
  });

  it("null takes the run out of every project and keeps it in the Library", async () => {
    const { raw, db, env } = openDb();
    insertRun(raw, { batch: "run", size: 2, cost: 0.5, project: "proj-a" });

    const res = await assign(env, { ids: ["run-1"], projectId: null });
    expect(await res.json()).toEqual({ projectId: null, assigned: 2, outputs: 2, batches: ["run"], skipped: [] });
    expect(projectOf(raw, "run-0")).toBeNull();
    expect(projectOf(raw, "run-1")).toBeNull();
    expect(raw.prepare(`SELECT COUNT(*) AS n FROM generations`).get()).toEqual({ n: 2 });
    expect(await spendUsd(db, "proj-a")).toBe(0);
  });

  it("skips another user's id and another profile's media, and still assigns the rest", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "mine", size: 1, cost: 0.1 });
    insertRun(raw, { batch: "theirs", size: 1, cost: 0.1, user: OTHER_USER });
    insertRun(raw, { batch: "work", size: 1, cost: 0.1, profile: OTHER_PROFILE });

    const res = await assign(env, { ids: ["mine-0", "theirs-0", "work-0", "gone"], projectId: "proj-a" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      projectId: "proj-a",
      assigned: 1,
      outputs: 1,
      batches: ["mine"],
      skipped: [
        { id: "theirs-0", reason: "not-found" },
        { id: "work-0", reason: "other-profile" },
        { id: "gone", reason: "not-found" },
      ],
    });
    expect(projectOf(raw, "theirs-0")).toBeNull();
    expect(projectOf(raw, "work-0")).toBeNull();
  });

  it("refuses a project on another profile or another user's project, and changes nothing", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "run", size: 2, cost: 0.2, project: "proj-a" });
    for (const projectId of ["proj-work", "proj-theirs", "nope"]) {
      expect((await assign(env, { ids: ["run-0"], projectId })).status).toBe(404);
    }
    expect(projectOf(raw, "run-0")).toBe("proj-a");
  });

  it("counts only rows that moved when some are already in the target", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "there", size: 3, cost: 0.3, project: "proj-a" });
    insertRun(raw, { batch: "new", size: 1, cost: 0.1 });

    const res = await assign(env, { ids: ["there-0", "new-0"], projectId: "proj-a" });
    expect(await res.json()).toMatchObject({ assigned: 1, outputs: 4 });
    // Assigning again moves nothing, so the notice cannot claim it did.
    expect(await (await assign(env, { ids: ["there-0"], projectId: "proj-a" })).json()).toMatchObject({
      assigned: 0,
      outputs: 3,
    });
  });

  it("does not count a run twice when its ids arrive in two requests", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "run", size: 4, cost: 0.4 });
    const first = (await (await assign(env, { ids: ["run-0"], projectId: "proj-a" })).json()) as { assigned: number };
    const second = (await (await assign(env, { ids: ["run-3"], projectId: "proj-a" })).json()) as { assigned: number };
    expect(first.assigned + second.assigned).toBe(4);
  });

  it("a dry run reports the whole run's size and changes nothing", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "run", size: 4, cost: 0.4, project: "proj-a" });
    const res = await assign(env, { ids: ["run-1"], projectId: "proj-b", dryRun: true });
    expect(await res.json()).toEqual({ projectId: "proj-b", assigned: 4, outputs: 4, batches: ["run"], skipped: [] });
    for (let index = 0; index < 4; index += 1) expect(projectOf(raw, `run-${index}`)).toBe("proj-a");
  });

  it("leaves the project's own settings alone", async () => {
    const { raw, env } = openDb();
    insertRun(raw, { batch: "run", size: 1, cost: 0.2 });
    const before = raw.prepare(`SELECT * FROM projects WHERE id = 'proj-a'`).get();
    await assign(env, { ids: ["run-0"], projectId: "proj-a" });
    expect(raw.prepare(`SELECT * FROM projects WHERE id = 'proj-a'`).get()).toEqual(before);
  });
});
