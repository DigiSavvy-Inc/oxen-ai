import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  acceptTimeZone,
  rollUpSpend,
  spendDayKey,
  summarizeProjectSpend,
  weekStartKey,
  type SpendRow,
} from "../worker/project-spend";
import { loadProjectSpend } from "../worker/project-jobs";

/** Unix seconds for a UTC wall-clock time. */
function at(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

let seq = 0;

function row(partial: Partial<SpendRow> & { created_at: number }): SpendRow {
  seq += 1;
  return {
    id: `g${seq}`,
    batch_id: null,
    media_type: "image",
    mode: "text-to-image",
    status: "succeeded",
    cost: null,
    ...partial,
  };
}

/** One batch of `count` rows, each carrying the same whole-batch estimate, as /api/generate stores it. */
function batch(
  id: string,
  count: number,
  opts: { cost?: unknown; createdAt: number; mediaType?: string; mode?: string; statuses?: string[] },
): SpendRow[] {
  return Array.from({ length: count }, (_, index) =>
    row({
      id: `${id}-${index}`,
      batch_id: id,
      cost: opts.cost ?? null,
      created_at: opts.createdAt + index,
      media_type: opts.mediaType ?? "image",
      mode: opts.mode ?? "text-to-image",
      status: opts.statuses?.[index] ?? "succeeded",
    }),
  );
}

const NOW = at("2026-11-30T20:00:00Z");

describe("project spend totals", () => {
  it("counts a 4x batch once, at the estimate for the whole batch", () => {
    // Counting per row would read $1.60 for a run the composer priced at $0.40.
    const spend = summarizeProjectSpend(batch("b1", 4, { cost: 0.4, createdAt: at("2026-11-30T10:00:00Z") }), {
      now: NOW,
    });
    expect(spend.total).toEqual({ usd: 0.4, jobs: 1 });
    expect(spend.kinds.image).toEqual({ usd: 0.4, jobs: 1 });
    expect(spend.days).toEqual([{ date: "2026-11-30", image: 0.4, video: 0, audio: 0, total: 0.4, jobs: 1 }]);
  });

  it("splits image, video, and audio, and the kinds add up to the total", () => {
    const day = at("2026-11-30T10:00:00Z");
    const spend = summarizeProjectSpend(
      [
        ...batch("img", 2, { cost: 0.1, createdAt: day }),
        ...batch("vid", 1, { cost: 1.25, createdAt: day + 60, mediaType: "video", mode: "text-to-video" }),
        ...batch("aud", 1, { cost: "0.05", createdAt: day + 120, mediaType: "audio", mode: "text-to-audio" }),
        // No media type on the row: the mode says it was a video.
        ...batch("ref", 1, { cost: 0.5, createdAt: day + 180, mediaType: "", mode: "reference-to-video" }),
      ],
      { now: NOW },
    );
    expect(spend.kinds).toEqual({
      image: { usd: 0.1, jobs: 1 },
      video: { usd: 1.75, jobs: 2 },
      audio: { usd: 0.05, jobs: 1 },
    });
    expect(spend.total).toEqual({ usd: 1.9, jobs: 4 });
  });

  it("keeps failed and cancelled runs out of the totals, and counts a partial batch in full", () => {
    const day = at("2026-11-30T10:00:00Z");
    const spend = summarizeProjectSpend(
      [
        ...batch("failed", 2, { cost: 0.2, createdAt: day, statuses: ["failed", "failed"] }),
        ...batch("cancelled", 1, { cost: 0.3, createdAt: day + 10, statuses: ["cancelled"] }),
        ...batch("mixed-dead", 2, { createdAt: day + 20, statuses: ["failed", "cancelled"] }),
        ...batch("partial", 2, { cost: 0.5, createdAt: day + 30, statuses: ["succeeded", "failed"] }),
        ...batch("running", 1, { cost: 0.1, createdAt: day + 40, statuses: ["running"] }),
      ],
      { now: NOW },
    );
    expect(spend.total).toEqual({ usd: 0.6, jobs: 2 });
    expect(spend.failed).toEqual({ usd: 0.5, jobs: 3 });
    expect(spend.unknownJobs).toBe(0);
  });

  it("counts runs with no cost as unknown and reports when costs start", () => {
    const old = at("2026-10-01T10:00:00Z");
    const first = at("2026-11-02T10:00:00Z");
    const spend = summarizeProjectSpend(
      [
        ...batch("old", 4, { createdAt: old }),
        ...batch("garbage", 1, { cost: "n/a", createdAt: old + 60 }),
        ...batch("negative", 1, { cost: -1, createdAt: old + 120 }),
        ...batch("first", 1, { cost: 0.2, createdAt: first }),
        ...batch("later", 1, { cost: 0.3, createdAt: first + 86_400 }),
      ],
      { now: NOW },
    );
    expect(spend.unknownJobs).toBe(3);
    expect(spend.total).toEqual({ usd: 0.5, jobs: 2 });
    expect(spend.firstCostedAt).toBe(first);
  });

  it("is empty with no costed runs", () => {
    const spend = summarizeProjectSpend([], { now: NOW });
    expect(spend.total).toEqual({ usd: 0, jobs: 0 });
    expect(spend.days).toEqual([]);
    expect(spend.firstCostedAt).toBeNull();
  });
});

describe("project spend days", () => {
  it("takes the day in the client's time zone", () => {
    // 03:00 UTC on Nov 30 is still Nov 29 in Los Angeles and already midday in Tokyo.
    const rows = batch("b", 1, { cost: 0.1, createdAt: at("2026-11-30T03:00:00Z") });
    expect(summarizeProjectSpend(rows, { now: NOW, timeZone: "America/Los_Angeles" }).days[0]?.date).toBe(
      "2026-11-29",
    );
    expect(summarizeProjectSpend(rows, { now: NOW, timeZone: "Asia/Tokyo" }).days[0]?.date).toBe("2026-11-30");
    expect(summarizeProjectSpend(rows, { now: NOW }).days[0]?.date).toBe("2026-11-30");
  });

  it("falls back to UTC for a missing or unknown zone", () => {
    expect(acceptTimeZone(undefined)).toBe("UTC");
    expect(acceptTimeZone("Not/AZone")).toBe("UTC");
    expect(acceptTimeZone("x".repeat(200))).toBe("UTC");
    expect(acceptTimeZone("America/Los_Angeles")).toBe("America/Los_Angeles");
    expect(summarizeProjectSpend([], { now: NOW, timeZone: "Mars/Olympus" }).timeZone).toBe("UTC");
    expect(spendDayKey(at("2026-03-08T07:30:00Z"), "UTC")).toBe("2026-03-08");
  });

  it("lists days newest first", () => {
    const spend = summarizeProjectSpend(
      [
        ...batch("a", 1, { cost: 0.1, createdAt: at("2026-11-01T10:00:00Z") }),
        ...batch("b", 1, { cost: 0.2, createdAt: at("2026-11-20T10:00:00Z") }),
        ...batch("c", 1, { cost: 0.3, createdAt: at("2026-11-20T11:00:00Z") }),
      ],
      { now: NOW },
    );
    expect(spend.days.map((day) => [day.date, day.total, day.jobs])).toEqual([
      ["2026-11-20", 0.5, 2],
      ["2026-11-01", 0.1, 1],
    ]);
  });

  it("limits everything but the first-cost date to the range, by local day", () => {
    const rows = [
      ...batch("in", 1, { cost: 0.4, createdAt: at("2026-11-24T10:00:00Z") }),
      ...batch("edge-out", 1, { cost: 0.8, createdAt: at("2026-11-23T10:00:00Z") }),
      ...batch("old-unknown", 1, { createdAt: at("2026-11-01T10:00:00Z") }),
      ...batch("old-failed", 1, { cost: 1, createdAt: at("2026-11-01T11:00:00Z"), statuses: ["failed"] }),
    ];
    const week = summarizeProjectSpend(rows, { now: NOW, range: "7d" });
    expect(week.range).toBe("7d");
    expect(week.total).toEqual({ usd: 0.4, jobs: 1 });
    expect(week.unknownJobs).toBe(0);
    expect(week.failed).toEqual({ usd: 0, jobs: 0 });
    // A failed run still recorded its estimate, so costs start there.
    expect(week.firstCostedAt).toBe(at("2026-11-01T11:00:00Z"));
    const month = summarizeProjectSpend(rows, { now: NOW, range: "30d" });
    expect(month.total).toEqual({ usd: 1.2, jobs: 2 });
    expect(month.unknownJobs).toBe(1);
    expect(month.failed.jobs).toBe(1);
    expect(summarizeProjectSpend(rows, { now: NOW, range: "bogus" }).range).toBe("all");
  });
});

describe("spend roll-ups", () => {
  const rows = [
    ...batch("a", 1, { cost: 0.125, createdAt: at("2026-10-29T10:00:00Z") }),
    ...batch("b", 4, { cost: 0.4, createdAt: at("2026-11-01T10:00:00Z") }),
    ...batch("c", 1, { cost: 1.5, createdAt: at("2026-11-29T10:00:00Z"), mediaType: "video", mode: "text-to-video" }),
    ...batch("d", 1, { cost: 0.07, createdAt: at("2026-11-30T10:00:00Z"), mediaType: "audio", mode: "text-to-audio" }),
    ...batch("e", 1, { cost: 0.3, createdAt: at("2026-12-02T10:00:00Z") }),
  ];
  const spend = summarizeProjectSpend(rows, { now: at("2026-12-03T10:00:00Z") });

  it("starts weeks on Monday", () => {
    expect(weekStartKey("2026-11-30")).toBe("2026-11-30");
    expect(weekStartKey("2026-12-02")).toBe("2026-11-30");
    expect(weekStartKey("2026-11-29")).toBe("2026-11-23");
    expect(weekStartKey("2026-11-01")).toBe("2026-10-26");
  });

  it("groups by week and month, newest first", () => {
    expect(rollUpSpend(spend.days, "week").map((bucket) => [bucket.start, bucket.total, bucket.jobs])).toEqual([
      ["2026-11-30", 0.37, 2],
      ["2026-11-23", 1.5, 1],
      ["2026-10-26", 0.525, 2],
    ]);
    expect(rollUpSpend(spend.days, "month").map((bucket) => [bucket.start, bucket.total])).toEqual([
      ["2026-12-01", 0.3],
      ["2026-11-01", 1.97],
      ["2026-10-01", 0.125],
    ]);
  });

  it("adds up to the same total by day, week, and month", () => {
    for (const unit of ["day", "week", "month"] as const) {
      const buckets = rollUpSpend(spend.days, unit);
      const sum = (pick: (bucket: (typeof buckets)[number]) => number) =>
        Math.round(buckets.reduce((acc, bucket) => acc + pick(bucket), 0) * 10_000) / 10_000;
      expect(sum((bucket) => bucket.total)).toBe(spend.total.usd);
      expect(sum((bucket) => bucket.jobs)).toBe(spend.total.jobs);
      expect(sum((bucket) => bucket.image)).toBe(spend.kinds.image.usd);
      expect(sum((bucket) => bucket.video)).toBe(spend.kinds.video.usd);
      expect(sum((bucket) => bucket.audio)).toBe(spend.kinds.audio.usd);
    }
    expect(spend.total.usd).toBe(2.395);
  });
});

describe("loadProjectSpend", () => {
  const FILES = [
    "0001_init.sql",
    "0003_generation_batches.sql",
    "0004_generation_tags.sql",
    "0005_generation_thumbs.sql",
    "0009_galleries.sql",
    "0022_projects.sql",
    "0024_looks.sql",
    "0025_project_cast.sql",
    "0029_slots.sql",
    "0026_project_jobs.sql",
  ];

  function sqliteD1(): { raw: DatabaseSync; db: D1Database } {
    const raw = new DatabaseSync(":memory:");
    raw.exec("PRAGMA foreign_keys = OFF");
    for (const file of FILES) raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    const db = {
      prepare(sql: string) {
        return {
          bind: (...args: unknown[]) => ({
            async all() {
              return { results: raw.prepare(sql).all(...(args as (string | number | null)[])) };
            },
          }),
        };
      },
    } as unknown as D1Database;
    return { raw, db };
  }

  function insert(
    raw: DatabaseSync,
    values: { id: string; user?: string; project: string | null; batch: string; params: string; createdAt: number },
  ) {
    raw
      .prepare(
        `INSERT INTO generations (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type,
           params_json, batch_id, project_id, created_at, updated_at)
         VALUES (?, ?, ?, 'text-to-image', 'm', 'p', 'succeeded', 'image', ?, ?, ?, ?, ?)`,
      )
      .run(
        values.id,
        values.user ?? "u1",
        `ox-${values.id}`,
        values.params,
        values.batch,
        values.project,
        values.createdAt,
        values.createdAt,
      );
  }

  it("reads every generation in the project, one estimate per batch, and survives bad params", async () => {
    const { raw, db } = sqliteD1();
    const time = at("2026-11-30T10:00:00Z");
    const cost = JSON.stringify({ model: "m", studio_cost: 0.4 });
    for (let index = 0; index < 4; index += 1) {
      insert(raw, { id: `a${index}`, project: "p1", batch: "A", params: cost, createdAt: time + index });
    }
    insert(raw, { id: "bad", project: "p1", batch: "B", params: "{not json", createdAt: time + 10 });
    insert(raw, { id: "other-project", project: "p2", batch: "C", params: cost, createdAt: time });
    insert(raw, { id: "other-user", user: "u2", project: "p1", batch: "D", params: cost, createdAt: time });
    // More batches than the jobs list shows: spend still sees every one.
    for (let index = 0; index < 70; index += 1) {
      insert(raw, {
        id: `many${index}`,
        project: "p1",
        batch: `M${index}`,
        params: JSON.stringify({ studio_cost: 0.01 }),
        createdAt: time - 1000 - index,
      });
    }
    const spend = await loadProjectSpend(db, "u1", "p1", { now: NOW, timeZone: "UTC" });
    expect(spend.total).toEqual({ usd: 1.1, jobs: 71 });
    expect(spend.unknownJobs).toBe(1);
  });
});
