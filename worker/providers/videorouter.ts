import {
  PROVIDER_LABELS,
  ProviderApiError,
  ProviderPartialEnqueue,
  type DownloadedResult,
  type Provider,
  type ProviderEnqueued,
  type ProviderJob,
  type ProviderPoll,
  type ProviderQuote,
  type ProviderSettings,
} from "./types";

/**
 * VideoRouter (#92), video only. https://videorouter.sh/docs/api-reference
 *
 * Every job is charged in full at creation and refunded on failure. There is no `n`, no cancel,
 * no moderation fields, and no face input. Outputs are kept 30 days; Studio archives them to R2.
 * The mappers below are pure and exported for tests.
 */

export const VIDEOROUTER_BASE = "https://videorouter.sh/v1";
export const VIDEOROUTER_KEY_PREFIX = "llmr_sk_";
export const VIDEOROUTER_BILLING_URL = "https://videorouter.sh";
export const VIDEOROUTER_MAX_COUNT = 4;

const MODEL_CACHE_MS = 5 * 60 * 1000;
const DOWNLOAD_MS = 60_000;
const MAX_REDIRECTS = 5;

/** VideoRouter's own message about the request (bad model, no balance). Safe to show the user. */
export class VideoRouterError extends ProviderApiError {
  override name = "VideoRouterError";
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------------------------
// Models

export type VideoRouterRates = Record<string, number>;

export type VideoRouterModel = {
  id: string;
  name?: string;
  type?: string;
  endpoint?: string;
  pricing?: {
    currency?: string;
    unit?: string;
    rates?: VideoRouterRates;
    reference_video_rates?: VideoRouterRates;
    platform_fee_rate?: number;
  } | null;
  capabilities?: {
    start_image_url?: boolean;
    end_image_url?: boolean;
    keyframes?: boolean;
    input_references?: { images?: number; videos?: number; audio?: number; combined?: number } | null;
    generate_audio?: boolean;
    duration_secs?: { min?: number; max?: number; step?: number } | null;
    aspect_ratios?: string[] | null;
    reference_aspect_ratios?: string[] | null;
  } | null;
};

/** The composer controls for one VideoRouter model, built from capabilities and the rate keys. */
export type VideoRouterControls = {
  modelId: string;
  label: string;
  /** Rate keys, e.g. 480p, 720p. Null when the model has one flat rate (`*`). */
  resolutions: string[] | null;
  duration: { min: number; max: number; step: number } | null;
  aspectRatios: string[] | null;
  generateAudio: boolean;
  startImage: boolean;
  endImage: boolean;
  /** Most references per kind. Null when the model takes none. */
  references: { images: number; videos: number; audio: number; combined: number | null } | null;
  /** USD per second at each resolution (or `*`), before the platform fee. */
  rates: VideoRouterRates;
};

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown): number {
  const n = finiteNumber(value);
  return n != null && n > 0 ? Math.floor(n) : 0;
}

/** Only video jobs on /v1/videos. The list also carries image, audio, chat, and lipsync models. */
export function videoModelsFromList(data: unknown): VideoRouterModel[] {
  const list = (data as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry): entry is VideoRouterModel =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as VideoRouterModel).id === "string" &&
      (entry as VideoRouterModel).type === "video" &&
      (entry as VideoRouterModel).endpoint === "/v1/videos",
  );
}

/** Resolution order for display: by the number in the name, then by name. */
function resolutionOrder(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

export function controlsFromVideoRouterModel(model: VideoRouterModel): VideoRouterControls {
  const caps = model.capabilities ?? {};
  const rates: VideoRouterRates = {};
  for (const [key, value] of Object.entries(model.pricing?.rates ?? {})) {
    const rate = finiteNumber(value);
    if (rate != null && rate >= 0) rates[key] = rate;
  }
  const resolutions = Object.keys(rates).filter((key) => key !== "*").sort(resolutionOrder);
  const span = caps.duration_secs;
  const min = finiteNumber(span?.min);
  const max = finiteNumber(span?.max);
  const step = finiteNumber(span?.step);
  const refs = caps.input_references;
  const references = refs
    ? {
        images: nonNegativeInt(refs.images),
        videos: nonNegativeInt(refs.videos),
        audio: nonNegativeInt(refs.audio),
        combined: finiteNumber(refs.combined) != null ? nonNegativeInt(refs.combined) : null,
      }
    : null;
  return {
    modelId: model.id,
    label: model.name?.trim() || model.id,
    resolutions: resolutions.length > 0 ? resolutions : null,
    duration:
      min != null && max != null && max >= min ? { min, max, step: step != null && step > 0 ? step : 1 } : null,
    aspectRatios: Array.isArray(caps.aspect_ratios) && caps.aspect_ratios.length > 0 ? [...caps.aspect_ratios] : null,
    generateAudio: caps.generate_audio === true,
    startImage: caps.start_image_url === true,
    endImage: caps.end_image_url === true,
    references:
      references && references.images + references.videos + references.audio > 0 ? references : null,
    rates,
  };
}

// ---------------------------------------------------------------------------------------------
// Requests

export type VideoRouterReference =
  | { type: "image_url"; image_url: { url: string } }
  | { type: "video_url"; video_url: { url: string } }
  | { type: "audio_url"; audio_url: { url: string } };

/** `provider.allow_fallbacks` from the user's setting. Off unless they turned it on. */
export function providerRouting(settings: ProviderSettings): { allow_fallbacks: boolean } {
  return { allow_fallbacks: settings.allowFallbacks === true };
}

/** One VideoRouter job body (the same body prices a quote). References must be https URLs. */
export function videoRouterBody(job: ProviderJob, settings: ProviderSettings): Record<string, unknown> {
  const body: Record<string, unknown> = { model: job.model.trim(), prompt: job.prompt.trim() };
  if (job.durationSecs != null && Number.isFinite(job.durationSecs)) body.duration_secs = job.durationSecs;
  if (job.resolution) body.resolution = job.resolution;
  if (job.aspectRatio) body.aspect_ratio = job.aspectRatio;
  if (typeof job.generateAudio === "boolean") body.generate_audio = job.generateAudio;
  if (job.startImageUrl) body.start_image_url = job.startImageUrl;
  if (job.endImageUrl) body.end_image_url = job.endImageUrl;
  const references: VideoRouterReference[] = [
    ...job.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
    ...job.videos.map((url) => ({ type: "video_url" as const, video_url: { url } })),
    ...job.audios.map((url) => ({ type: "audio_url" as const, audio_url: { url } })),
  ];
  if (references.length > 0) body.input_references = references;
  body.provider = providerRouting(settings);
  return body;
}

/** VideoRouter's `{ error: { message, type, code } }`, or the fallback. */
export function videoRouterErrorText(data: unknown, fallback: string): string {
  const error = (data as { error?: unknown } | null)?.error;
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  const message = (data as { message?: unknown } | null)?.message;
  if (typeof message === "string" && message.trim()) return message.trim();
  return fallback;
}

type UnverifiedField = { field?: unknown; hosts?: unknown; reason?: unknown };

/** The quiet notes under Generate: what the router changed, ignores, or cannot check. */
export function quoteNotes(check: unknown): string[] {
  if (!check || typeof check !== "object") return [];
  const record = check as { adjusted?: unknown; ignored_fields?: unknown; unverified?: unknown };
  const notes: string[] = [];
  const adjusted = record.adjusted;
  if (Array.isArray(adjusted) && adjusted.length > 0) {
    const fields = adjusted
      .map((entry) =>
        typeof entry === "string" ? entry : typeof entry?.field === "string" ? (entry.field as string) : null,
      )
      .filter((field): field is string => Boolean(field));
    notes.push(fields.length > 0 ? `Adjusted by the host: ${fields.join(", ")}` : "The host adjusts some settings");
  } else if (adjusted && typeof adjusted === "object" && !Array.isArray(adjusted)) {
    const fields = Object.keys(adjusted as Record<string, unknown>);
    if (fields.length > 0) notes.push(`Adjusted by the host: ${fields.join(", ")}`);
  }
  if (Array.isArray(record.ignored_fields) && record.ignored_fields.length > 0) {
    const fields = record.ignored_fields.filter((field): field is string => typeof field === "string");
    if (fields.length > 0) notes.push(`Ignored: ${fields.join(", ")}`);
  }
  if (Array.isArray(record.unverified) && record.unverified.length > 0) {
    const fields = (record.unverified as UnverifiedField[])
      .map((entry) => (typeof entry?.field === "string" ? entry.field : null))
      .filter((field): field is string => Boolean(field));
    notes.push(fields.length > 0 ? `Not confirmed by the host: ${fields.join(", ")}` : "Some settings are not confirmed");
  }
  return notes;
}

/** POST /pricing/estimate → a quote. `max_cost_usd` missing means the estimate is the most it costs. */
export function quoteFromEstimate(data: unknown): ProviderQuote | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { estimated_cost_usd?: unknown; max_cost_usd?: unknown; request_check?: unknown };
  const estimateUsd = finiteNumber(
    typeof record.estimated_cost_usd === "string" ? Number(record.estimated_cost_usd) : record.estimated_cost_usd,
  );
  if (estimateUsd == null || estimateUsd < 0) return null;
  const rawMax = finiteNumber(
    typeof record.max_cost_usd === "string" ? Number(record.max_cost_usd) : record.max_cost_usd,
  );
  const maxUsd = rawMax != null && rawMax >= estimateUsd ? rawMax : estimateUsd;
  return { estimateUsd, maxUsd, notes: quoteNotes(record.request_check) };
}

/** The quote for `count` separate jobs. */
export function multiplyQuote(quote: ProviderQuote, count: number): ProviderQuote {
  const n = Math.max(1, Math.floor(count));
  const round = (value: number) => Math.round(value * n * 10_000) / 10_000;
  return { estimateUsd: round(quote.estimateUsd), maxUsd: round(quote.maxUsd), notes: quote.notes };
}

/** VideoRouter status words in Studio's: queued, running, succeeded, failed. */
export function studioStatus(status: unknown): string {
  switch (status) {
    case "queued":
      return "queued";
    case "in_progress":
      return "running";
    case "completed":
      return "succeeded";
    case "failed":
      return "failed";
    default:
      return typeof status === "string" && status ? status : "queued";
  }
}

/**
 * The host that runs a job. VideoRouter's create and poll bodies are only
 * `{ id, status, data, error, cost_usd }`, with no host field; the host is the job id's prefix before
 * the first colon ("toapis:tsk_vid_01…" → "toapis"). Without one, a host-prefixed model id
 * ("atlascloud/seedance-2.0") names it. A bare routed model name names none.
 */
export function videoRouterHost(jobId: unknown, model?: unknown): string | null {
  if (typeof jobId === "string") {
    const colon = jobId.indexOf(":");
    const prefix = colon > 0 ? jobId.slice(0, colon).trim() : "";
    if (prefix) return prefix;
  }
  if (typeof model === "string") {
    const slash = model.indexOf("/");
    const prefix = slash > 0 ? model.slice(0, slash).trim() : "";
    if (prefix) return prefix;
  }
  return null;
}

/**
 * GET /videos/{id} → a provider poll. A failed job was refunded, so its cost is 0. `jobId` is the
 * id Studio asked about, used for the host when the body has no id.
 */
export function pollFromVideo(data: unknown, jobId?: string): ProviderPoll {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const status = studioStatus(record.status);
  const outputs = Array.isArray(record.data) ? record.data : [];
  const first = outputs[0] as { url?: unknown } | undefined;
  const resultUrl = typeof first?.url === "string" && first.url.trim() ? first.url.trim() : null;
  const reported = finiteNumber(typeof record.cost_usd === "string" ? Number(record.cost_usd) : record.cost_usd);
  const costUsd = status === "failed" ? 0 : status === "succeeded" ? reported : null;
  const error =
    status === "failed" ? videoRouterErrorText(record, "VideoRouter generation failed") : null;
  return {
    status,
    resultUrl,
    costUsd: costUsd != null && costUsd >= 0 ? costUsd : null,
    error,
    host: videoRouterHost(typeof record.id === "string" && record.id ? record.id : jobId),
    raw: record,
  };
}

/** GET /balance → spendable USD (available, else the balance). */
export function balanceFromResponse(data: unknown): number | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { available_usd?: unknown; balance_usd?: unknown };
  return finiteNumber(record.available_usd) ?? finiteNumber(record.balance_usd);
}

// ---------------------------------------------------------------------------------------------
// HTTP

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: { message: text.slice(0, 300) } };
  }
}

async function videoRouterFetch(
  key: string,
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  if (init.body) headers.set("Content-Type", "application/json");
  if (init.idempotencyKey) headers.set("Idempotency-Key", init.idempotencyKey);
  const res = await fetch(`${VIDEOROUTER_BASE}${path}`, { ...init, headers });
  const data = await readJson(res);
  if (!res.ok) {
    throw new VideoRouterError(videoRouterErrorText(data, `VideoRouter request failed (${res.status})`), res.status);
  }
  return data;
}

const modelCache = new Map<string, { at: number; models: VideoRouterModel[] }>();

/** Tests share one module; a cached list must not leak between cases. */
export function resetVideoRouterModelCache(): void {
  modelCache.clear();
}

async function cacheKeyFor(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listVideoRouterModels(key: string): Promise<VideoRouterModel[]> {
  const cacheKey = await cacheKeyFor(key);
  const cached = modelCache.get(cacheKey);
  if (cached && Date.now() - cached.at < MODEL_CACHE_MS) return cached.models;
  const models = videoModelsFromList(await videoRouterFetch(key, "/models"));
  modelCache.set(cacheKey, { at: Date.now(), models });
  return models;
}

/**
 * Sends `job.count` separate jobs, each with its own Idempotency-Key. When a later job fails after
 * earlier ones were created (and charged), it stops and throws ProviderPartialEnqueue with the
 * created ones, so Studio records them and says how many of the wanted jobs were made. A run where
 * nothing was created throws the error itself.
 */
export async function enqueueVideoRouterJobs(
  key: string,
  job: ProviderJob,
  settings: ProviderSettings,
  newKey: () => string = () => crypto.randomUUID(),
): Promise<ProviderEnqueued[]> {
  const count = Math.min(Math.max(Math.floor(job.count) || 1, 1), VIDEOROUTER_MAX_COUNT);
  const body = JSON.stringify(videoRouterBody(job, settings));
  const created: ProviderEnqueued[] = [];
  for (let index = 0; index < count; index += 1) {
    try {
      const data = (await videoRouterFetch(key, "/videos", {
        method: "POST",
        body,
        idempotencyKey: newKey(),
      })) as Record<string, unknown>;
      const id = typeof data.id === "string" ? data.id : "";
      if (!id) throw new VideoRouterError("VideoRouter returned no job id", 502);
      created.push({ jobId: id, status: studioStatus(data.status), host: videoRouterHost(id, job.model) });
    } catch (err) {
      if (created.length === 0) throw err;
      console.error("videorouter partial enqueue", err instanceof Error ? err.name : "unknown");
      // Only VideoRouter's own words about the request are shown; anything else stays generic.
      const reason = err instanceof ProviderApiError ? err.message : "VideoRouter did not answer";
      throw new ProviderPartialEnqueue(created, count, reason);
    }
  }
  return created;
}

/** Downloads a finished video. The key is never sent: output URLs are public CDN links. */
export async function downloadVideoRouterResult(url: string): Promise<DownloadedResult> {
  const signal = AbortSignal.timeout(DOWNLOAD_MS);
  let target = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (target.protocol !== "https:") throw new VideoRouterError("VideoRouter result is not https", 502);
    const res = await fetch(target.toString(), { redirect: "manual", signal });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (location) {
      target = new URL(location, target);
      continue;
    }
    if (!res.ok) throw new VideoRouterError(`VideoRouter result download failed (${res.status})`, res.status);
    return {
      bytes: await res.arrayBuffer(),
      contentType: res.headers.get("content-type") || "video/mp4",
    };
  }
  throw new VideoRouterError("VideoRouter result redirected too many times", 502);
}

export const videoRouterProvider: Provider = {
  id: "videorouter",
  label: PROVIDER_LABELS.videorouter,
  kinds: ["video"],
  canCancel: false,
  quotes: true,
  maxCount: VIDEOROUTER_MAX_COUNT,
  billingUrl: VIDEOROUTER_BILLING_URL,
  listModels: async (key) => (await listVideoRouterModels(key)).map(controlsFromVideoRouterModel),
  quote: async (key, job, settings) =>
    quoteFromEstimate(
      await videoRouterFetch(key, "/pricing/estimate", {
        method: "POST",
        body: JSON.stringify(videoRouterBody(job, settings)),
      }),
    ),
  enqueue: (key, job, settings) => enqueueVideoRouterJobs(key, job as ProviderJob, settings),
  // A 5xx (including an unknown id, which returned 500 in testing) throws, and the poll path
  // counts it like an Oxen poll failure instead of failing the job.
  poll: async (key, jobId) =>
    pollFromVideo(await videoRouterFetch(key, `/videos/${encodeURIComponent(jobId)}`), jobId),
  balance: async (key) => balanceFromResponse(await videoRouterFetch(key, "/balance")),
  download: (_key, url) => downloadVideoRouterResult(url),
};
