/**
 * Generation providers (#92). Oxen is the default and the only one for chat.
 * Another provider is one adapter file implementing `Provider`, registered in ./index.ts. The
 * generate, poll, archive, cancel, and delete paths read the provider from the generation row
 * and call it through this interface, so they do not change when a provider is added.
 *
 * No bindings here: the client imports the ids and kinds.
 */

export const PROVIDER_IDS = ["oxen", "videorouter"] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export const DEFAULT_PROVIDER: ProviderId = "oxen";

/** Display names. Every surface that names a provider goes through `providerDisplayLabel`. */
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  oxen: "Oxen",
  videorouter: "VideoRouter",
};

/**
 * The words Studio shows for who ran (or will run) a job: "VideoRouter", or with the host that
 * ran it, "VideoRouter · atlascloud". An unknown id reads as Oxen, like rowProviderId.
 */
export function providerDisplayLabel(provider: unknown, host?: string | null): string {
  const id = acceptProviderId(provider) ?? DEFAULT_PROVIDER;
  const label = PROVIDER_LABELS[id];
  const where = typeof host === "string" ? host.trim() : "";
  return where && where.toLowerCase() !== label.toLowerCase() ? `${label} · ${where}` : label;
}

/**
 * A provider's answer about the user's own request. Safe to show them, like OxenApiError.
 * `mayHaveCharged` is true when the provider accepted the job (a 2xx) and then sent no usable file,
 * so the job may be billed; otherwise the provider refused it and nothing was charged.
 */
export class ProviderApiError extends Error {
  override name = "ProviderApiError";
  readonly mayHaveCharged: boolean;
  constructor(message: string, opts: { mayHaveCharged?: boolean } = {}) {
    super(message);
    this.mayHaveCharged = opts.mayHaveCharged === true;
  }
}

/** What a provider can make. Chat is Oxen-only and never reaches the generic path. */
export type ProviderKind = "image" | "video" | "audio" | "chat";

/**
 * A price before sending. `maxUsd` equals `estimateUsd` when the job cannot cost more. Both are
 * null when the provider settles the price only after the job (token-billed or at cost); `notes`
 * then says why. Such a job may still run: the charge is recorded when it is known.
 */
export type ProviderQuote = {
  estimateUsd: number | null;
  maxUsd: number | null;
  /** Plain lines on what may differ from the request (fields ignored, adjusted, or unverified). */
  notes: string[];
};

export type ProviderEnqueued = {
  jobId: string;
  status: string;
  /** The host that took the job, when the provider routes between hosts. */
  host?: string | null;
};

/**
 * Thrown by `enqueue` when some outputs were created (and may be charged) and a later one failed.
 * The route records the created jobs and tells the person how many of the wanted outputs were made.
 */
export class ProviderPartialEnqueue extends Error {
  override name = "ProviderPartialEnqueue";
  readonly created: ProviderEnqueued[];
  readonly wanted: number;
  readonly reason: string;
  constructor(created: ProviderEnqueued[], wanted: number, reason: string) {
    super(`Only ${created.length} of ${wanted} jobs were created: ${reason}`);
    this.created = created;
    this.wanted = wanted;
    this.reason = reason;
  }
}

/** The plain words for a run where only some of the outputs were created. */
export function partialEnqueueMessage(label: string, made: number, wanted: number, reason: string): string {
  const what = wanted === 1 ? "job" : "jobs";
  const why = reason.trim().replace(/\.$/, "");
  return `${label} took ${made} of ${wanted} ${what}; the rest were not sent${why ? ` (${why})` : ""}. Only the ${made} shown will run and be charged.`;
}

/** One poll of a remote job, in Studio's status words (queued, running, succeeded, failed, cancelled). */
export type ProviderPoll = {
  status: string;
  resultUrl: string | null;
  /** The real charge in USD, when the provider reports one. A failed job reports 0. */
  costUsd: number | null;
  error: string | null;
  /** The host that ran the job, when the provider routes between hosts. */
  host?: string | null;
  enqueuedAt?: number | null;
  startedAt?: number | null;
  etaSeconds?: number | null;
  progress?: number | null;
  /** The provider's own response, for provider-only extras (Oxen drafts). */
  raw?: Record<string, unknown>;
  /** The finished file itself, when the provider returns bytes instead of a link. Archived as is. */
  file?: DownloadedResult;
  /** Nothing new to record: the row is left exactly as it is (an inline call still in flight). */
  unchanged?: boolean;
};

/**
 * One output from a provider call that answers in the same request (`Provider.run`): either the
 * finished file, or a job id the poll path follows when the call handed the work off.
 */
export type ProviderRun =
  | {
      status: "succeeded";
      jobId: string | null;
      /** The file, or null when only the link came back (it is archived from the link later). */
      file: DownloadedResult | null;
      /** The provider's link to the file, when it gave one. */
      resultUrl: string | null;
      /** The real charge, when the response reports one. */
      costUsd: number | null;
      host: string | null;
    }
  | { status: "queued" | "running"; jobId: string; host: string | null };

const INLINE_PREFIX = "inline-";

/**
 * An inline call with no answer after this long was lost, not slow. The runner's alarm may run for
 * 15 minutes, so this waits longer than that before the poll path gives up on the row.
 */
export const INLINE_LOST_MS = 20 * 60 * 1000;

/**
 * The job id a row holds while its inline call (`Provider.run`) is in flight; there is no remote
 * id yet. It carries the start time, so a call the Worker never finished can be told apart from a
 * slow one. No colon, so it never reads as a host.
 */
export function inlineJobId(now: number = Date.now(), id: string = crypto.randomUUID()): string {
  return `${INLINE_PREFIX}${now}-${id}`;
}

export function isInlineJobId(jobId: string): boolean {
  return jobId.startsWith(INLINE_PREFIX);
}

/** The poll of a row whose inline call is in flight: left alone, unless it has been far too long. */
export function pollInline(jobId: string, label: string, now: number = Date.now()): ProviderPoll {
  const started = Number.parseInt(jobId.slice(INLINE_PREFIX.length), 10);
  if (Number.isFinite(started) && now - started > INLINE_LOST_MS) {
    return {
      status: "failed",
      resultUrl: null,
      costUsd: null,
      error: `Studio lost this job before ${label} answered, so no file was saved. ${label} may still have charged for it; check your balance there.`,
      host: null,
    };
  }
  return { status: "running", resultUrl: null, costUsd: null, error: null, host: null, unchanged: true };
}

/**
 * A provider-neutral job. The route resolves references to signed Studio https URLs before an
 * adapter sees them; adapters map this to their own request body.
 */
export type ProviderJob = {
  model: string;
  prompt: string;
  kind: "image" | "video" | "audio";
  durationSecs?: number;
  /** VideoRouter `duration_secs: "auto"`: the model picks the length. Takes the place of `durationSecs`. */
  autoDuration?: boolean;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  startImageUrl?: string;
  endImageUrl?: string;
  images: string[];
  videos: string[];
  audios: string[];
  /** Outputs wanted. A provider without `n` sends this many separate jobs. */
  count: number;
  /** A speech model's voice id. */
  voice?: string;
  /** VideoRouter `task_type`: continue or change the one reference video. Absent means the model's own default. */
  taskType?: "edit" | "extend";
};

/** Per-user provider settings stored with the key (provider_keys.settings_json). */
export type ProviderSettings = {
  /** VideoRouter: let the router try pricier hosts when the first is unavailable. Off by default. */
  allowFallbacks?: boolean;
};

export type DownloadedResult = { bytes: ArrayBuffer; contentType: string };

export interface Provider {
  id: ProviderId;
  label: string;
  kinds: readonly ProviderKind[];
  /** False when the provider has no cancel endpoint. The UI then offers Remove from Studio only. */
  canCancel: boolean;
  /**
   * True when `quote` prices a job. A job on such a provider is never sent without a quote: the
   * composer waits for one, and /api/generate refuses when the provider cannot price the job.
   */
  quotes: boolean;
  /** Most outputs one Generate press may ask for. */
  maxCount: number;
  /** Where Buy Credits links while this provider is selected. */
  billingUrl?: string;
  /** Models ready for the composer (Oxen: catalog entries; others: their control summaries). */
  listModels(key: string): Promise<unknown[]>;
  /** A price for `job`, or null when the provider has no quote endpoint (the composer estimates). */
  quote(key: string, job: ProviderJob, settings: ProviderSettings): Promise<ProviderQuote | null>;
  /** Sends the job. Returns one entry per output; all share one Studio batch. */
  enqueue(
    key: string,
    job: ProviderJob | Record<string, unknown>,
    settings: ProviderSettings,
  ): Promise<ProviderEnqueued[]>;
  /** `context.kind` is the row's media type, for a provider whose poll path differs by kind. */
  poll(key: string, jobId: string, context?: { kind?: string | null }): Promise<ProviderPoll>;
  /**
   * True when this job's calls answer in the same request instead of queueing (VideoRouter images
   * and audio). The route records one row per output first and hands the calls to the inline
   * runner (a Durable Object alarm), which calls `run` for each, so a page closed mid-call cannot
   * lose the paid result.
   */
  answersInline?(job: ProviderJob): boolean;
  /** One output of an inline job. `idempotencyKey` is unique per output. */
  run?(key: string, job: ProviderJob, settings: ProviderSettings, idempotencyKey: string): Promise<ProviderRun>;
  cancel?(key: string, jobId: string): Promise<void>;
  /** Remaining balance in USD, or null when unknown. */
  balance?(key: string): Promise<number | null>;
  /** Downloads a finished result so Studio can archive it in R2. Must not leak the key off-host. */
  download(key: string, url: string): Promise<DownloadedResult>;
}

export function acceptProviderId(raw: unknown): ProviderId | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return (PROVIDER_IDS as readonly string[]).includes(value) ? (value as ProviderId) : null;
}

/**
 * The provider that ran a generation row. Rows written before migration 0035, or read while it
 * is not yet applied, have no `provider` and are Oxen's.
 */
export function rowProviderId(row: { provider?: unknown } | null | undefined): ProviderId {
  return acceptProviderId(row?.provider) ?? DEFAULT_PROVIDER;
}

export function acceptProviderSettings(raw: unknown): ProviderSettings {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const out: ProviderSettings = {};
  if (typeof record.allowFallbacks === "boolean") out.allowFallbacks = record.allowFallbacks;
  return out;
}
