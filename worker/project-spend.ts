import { acceptJobCost } from "./job-record";
import { rowProviderId, type ProviderId } from "./providers/types";

/**
 * Project spend (#90): what a project's runs cost, from the composer's estimate stored as
 * `studio_cost` on each generation row. Every row of a batch carries the estimate for the whole
 * batch, so a batch counts once. These are Studio's estimates at run time, not Oxen's bill.
 *
 * A provider that reports its real charge (Oxen, VideoRouter) stores it per row in
 * `actual_cost_usd`. When every row of a batch has one, the batch counts their sum instead of
 * the estimate.
 *
 * No bindings here, so the client can share the types and the roll-ups.
 */

export type SpendKind = "image" | "video" | "audio";

export const SPEND_KINDS: readonly SpendKind[] = ["image", "video", "audio"];

export type SpendRange = "all" | "30d" | "7d";

export type SpendUnit = "day" | "week" | "month";

/** One generation row as the spend query reads it. `cost` is `json_extract(params_json, '$.studio_cost')`. */
export type SpendRow = {
  id: string;
  batch_id: string | null;
  media_type: string | null;
  mode: string | null;
  status: string;
  created_at: number;
  cost: unknown;
  /** The provider's real charge for this row (`actual_cost_usd`). Missing before migration 0035. */
  actual_cost?: unknown;
  /** Missing before migration 0035, which means Oxen. */
  provider?: string | null;
};

export type SpendTotal = { usd: number; jobs: number };

/** One local day. Amounts in USD; `jobs` is how many costed jobs ran that day. */
export type SpendDay = {
  date: string;
  image: number;
  video: number;
  audio: number;
  total: number;
  jobs: number;
};

/** A day, week (starting Monday), or month. `start` is its first day, YYYY-MM-DD. */
export type SpendBucket = SpendDay & { start: string };

export type ProjectSpendJson = {
  timeZone: string;
  range: SpendRange;
  total: SpendTotal;
  kinds: Record<SpendKind, SpendTotal>;
  /** Days with costed jobs, newest first. */
  days: SpendDay[];
  /** Jobs in range that count but have no cost recorded. */
  unknownJobs: number;
  /** When the first job with a recorded cost ran (unix seconds), across all time. */
  firstCostedAt: number | null;
  /** Failed and cancelled jobs in range. Not part of the totals. */
  failed: SpendTotal;
  /** Jobs in the totals that use the provider's real charge instead of the estimate. */
  actualJobs: number;
  /** The totals split by the provider that ran each job. Only providers with jobs in range. */
  providers: Partial<Record<ProviderId, SpendTotal>>;
};

const TIME_ZONE_MAX = 64;

export function roundUsd(amount: number): number {
  return Math.round(amount * 10_000) / 10_000;
}

/** An IANA zone the runtime knows, or UTC. */
export function acceptTimeZone(raw: unknown): string {
  if (typeof raw !== "string") return "UTC";
  const zone = raw.trim();
  if (!zone || zone.length > TIME_ZONE_MAX) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

export function acceptSpendRange(raw: unknown): SpendRange {
  return raw === "30d" || raw === "7d" ? raw : "all";
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day (YYYY-MM-DD) a unix time falls on in this zone. */
export function spendDayKey(seconds: number, timeZone: string): string {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormats.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(seconds * 1000));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function dayKeyToUtc(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
}

function utcToDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDayKey(key: string, days: number): string {
  const date = dayKeyToUtc(key);
  date.setUTCDate(date.getUTCDate() + days);
  return utcToDayKey(date);
}

/** The Monday on or before this day. */
export function weekStartKey(key: string): string {
  const offset = (dayKeyToUtc(key).getUTCDay() + 6) % 7;
  return shiftDayKey(key, -offset);
}

export function spendKind(mediaType: string | null | undefined, mode: string | null | undefined): SpendKind {
  if (mediaType === "image" || mediaType === "video" || mediaType === "audio") return mediaType;
  const value = mode ?? "";
  if (value.endsWith("-video")) return "video";
  if (value.endsWith("-audio")) return "audio";
  return "image";
}

type SpendBatch = {
  createdAt: number;
  kind: SpendKind;
  cost: number | null;
  /** True when `cost` is the provider's real charge, not the estimate. */
  actual: boolean;
  provider: ProviderId;
  failed: boolean;
};

const DEAD = new Set(["failed", "cancelled"]);

/** Rows grouped by batch. A batch is failed only when every output failed or was cancelled. */
export function spendBatches(rows: readonly SpendRow[]): SpendBatch[] {
  const groups = new Map<string, SpendRow[]>();
  for (const row of rows) {
    const key = row.batch_id || row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].map((group) => {
    const ordered = [...group].sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
    const first = ordered[0]!;
    let cost: number | null = null;
    for (const row of ordered) {
      cost = acceptJobCost(row.cost);
      if (cost != null) break;
    }
    // Each row's real charge is for that row alone; the batch is their sum once all are known.
    const charges = ordered.map((row) => acceptJobCost(row.actual_cost));
    const actual = charges.every((charge) => charge != null);
    if (actual) cost = roundUsd(charges.reduce<number>((sum, charge) => sum + (charge ?? 0), 0));
    return {
      createdAt: first.created_at,
      kind: spendKind(first.media_type, first.mode),
      cost,
      actual,
      provider: rowProviderId(first),
      failed: ordered.every((row) => DEAD.has(row.status)),
    };
  });
}

function emptyDay(date: string): SpendDay {
  return { date, image: 0, video: 0, audio: 0, total: 0, jobs: 0 };
}

/** The first day a range covers, in this zone. Null for all time. */
export function rangeStartKey(range: SpendRange, now: number, timeZone: string): string | null {
  if (range === "all") return null;
  const span = range === "7d" ? 7 : 30;
  return shiftDayKey(spendDayKey(now, timeZone), -(span - 1));
}

export function summarizeProjectSpend(
  rows: readonly SpendRow[],
  opts: { timeZone?: unknown; range?: unknown; now: number },
): ProjectSpendJson {
  const timeZone = acceptTimeZone(opts.timeZone);
  const range = acceptSpendRange(opts.range);
  const from = rangeStartKey(range, opts.now, timeZone);
  const kinds: Record<SpendKind, SpendTotal> = {
    image: { usd: 0, jobs: 0 },
    video: { usd: 0, jobs: 0 },
    audio: { usd: 0, jobs: 0 },
  };
  const total: SpendTotal = { usd: 0, jobs: 0 };
  const failed: SpendTotal = { usd: 0, jobs: 0 };
  const days = new Map<string, SpendDay>();
  let unknownJobs = 0;
  let actualJobs = 0;
  const providers: Partial<Record<ProviderId, SpendTotal>> = {};
  let firstCostedAt: number | null = null;

  for (const batch of spendBatches(rows)) {
    if (batch.cost != null && (firstCostedAt == null || batch.createdAt < firstCostedAt)) {
      firstCostedAt = batch.createdAt;
    }
    const date = spendDayKey(batch.createdAt, timeZone);
    if (from && date < from) continue;
    if (batch.failed) {
      failed.jobs += 1;
      if (batch.cost != null) failed.usd = roundUsd(failed.usd + batch.cost);
      continue;
    }
    if (batch.cost == null) {
      unknownJobs += 1;
      continue;
    }
    const kind = kinds[batch.kind];
    kind.usd = roundUsd(kind.usd + batch.cost);
    kind.jobs += 1;
    total.usd = roundUsd(total.usd + batch.cost);
    total.jobs += 1;
    if (batch.actual) actualJobs += 1;
    const byProvider = providers[batch.provider] ?? { usd: 0, jobs: 0 };
    byProvider.usd = roundUsd(byProvider.usd + batch.cost);
    byProvider.jobs += 1;
    providers[batch.provider] = byProvider;
    const day = days.get(date) ?? emptyDay(date);
    day[batch.kind] = roundUsd(day[batch.kind] + batch.cost);
    day.total = roundUsd(day.total + batch.cost);
    day.jobs += 1;
    days.set(date, day);
  }

  return {
    timeZone,
    range,
    total,
    kinds,
    days: [...days.values()].sort((a, b) => b.date.localeCompare(a.date)),
    unknownJobs,
    firstCostedAt,
    failed,
    actualJobs,
    providers,
  };
}

function bucketStart(date: string, unit: SpendUnit): string {
  if (unit === "week") return weekStartKey(date);
  if (unit === "month") return `${date.slice(0, 7)}-01`;
  return date;
}

/** Days rolled up by day, week, or month, newest first. Each roll-up adds up to the same total. */
export function rollUpSpend(days: readonly SpendDay[], unit: SpendUnit): SpendBucket[] {
  const buckets = new Map<string, SpendBucket>();
  for (const day of days) {
    const start = bucketStart(day.date, unit);
    const bucket = buckets.get(start) ?? { ...emptyDay(start), start };
    for (const kind of SPEND_KINDS) bucket[kind] = roundUsd(bucket[kind] + day[kind]);
    bucket.total = roundUsd(bucket.total + day.total);
    bucket.jobs += day.jobs;
    buckets.set(start, bucket);
  }
  return [...buckets.values()].sort((a, b) => b.start.localeCompare(a.start));
}
