import {
  isInlineJobId,
  pollInline,
  PROVIDER_LABELS,
  ProviderApiError,
  ProviderPartialEnqueue,
  type DownloadedResult,
  type Provider,
  type ProviderEnqueued,
  type ProviderJob,
  type ProviderPoll,
  type ProviderQuote,
  type ProviderRun,
  type ProviderSettings,
} from "./types";

/**
 * VideoRouter (#92 video, #94 images and audio). https://videorouter.sh/docs/api-reference
 *
 * Every video job is charged in full at creation and refunded on failure. There is no `n`, no
 * cancel, no moderation fields, and no face input. Outputs are kept 30 days; Studio archives them
 * to R2. The mappers below are pure and exported for tests.
 *
 * Images and audio answer in the same request (`run`). Studio makes that call from a Durable
 * Object alarm (InlineRunner in worker/index.ts), not from the browser's request, so a closed page
 * cannot lose a paid file. Images wait at most IMAGE_MAX_WAIT_SEC and then hand off to a job id the
 * poll path follows; audio comes back as the file's bytes.
 *
 * The real charge, fee included, is the `x-llmrouter-cost-usd` response header on images, speech,
 * and sound effects. An image body's `usage.cost` is the price before the fee.
 */

export const VIDEOROUTER_BASE = "https://videorouter.sh/v1";
export const VIDEOROUTER_KEY_PREFIX = "llmr_sk_";
export const VIDEOROUTER_BILLING_URL = "https://videorouter.sh/billing";
export const VIDEOROUTER_MAX_COUNT = 4;

/**
 * How long an image call waits before VideoRouter hands it off to a job id (it allows 10–270).
 * Short, so a slow image finishes on the existing poll path instead of holding the runner.
 */
export const IMAGE_MAX_WAIT_SEC = 20;
/** VideoRouter's platform fee on top of a model's rate. */
export const VIDEOROUTER_FEE_RATE = 0.025;
/** The response header with the real charge in USD, fee included. */
export const VIDEOROUTER_COST_HEADER = "x-llmrouter-cost-usd";

const MODEL_CACHE_MS = 5 * 60 * 1000;
const DOWNLOAD_MS = 60_000;
const MAX_REDIRECTS = 5;

/** VideoRouter's own message about the request (bad model, no balance). Safe to show the user. */
export class VideoRouterError extends ProviderApiError {
  override name = "VideoRouterError";
  readonly status: number;
  constructor(message: string, status: number, opts: { mayHaveCharged?: boolean } = {}) {
    super(message, opts);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------------------------
// Models

export type VideoRouterRates = Record<string, number>;

/** The model types Studio runs, from `GET /models` `type`. */
export type VideoRouterKind = "video" | "image" | "speech" | "music" | "sfx";

/** The endpoint each type is listed with. A model on any other endpoint is not one Studio runs. */
export const VIDEOROUTER_ENDPOINTS: Record<VideoRouterKind, string> = {
  video: "/v1/videos",
  image: "/v1/images",
  speech: "/v1/audio/speech",
  music: "/v1/audio/music",
  sfx: "/v1/audio/sfx",
};

export function isAudioKind(kind: VideoRouterKind | null | undefined): kind is "speech" | "music" | "sfx" {
  return kind === "speech" || kind === "music" || kind === "sfx";
}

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
    /** `auto`: takes `duration_secs: "auto"` (Seedance rows on atlascloud and fal, 2026-12-09). */
    duration_secs?: { min?: number; max?: number; step?: number; auto?: boolean } | null;
    /**
     * Ratios the host schema allows. A string array is used as given (`"auto"` only when listed).
     * Some rows use the duration shape: `{ values, auto }`, where `auto: true` adds `"auto"`.
     */
    aspect_ratios?: VideoRouterAspectList;
    /** Reference-to-video and edit. Same shapes as `aspect_ratios`. Null means the row did not say. */
    reference_aspect_ratios?: VideoRouterAspectList;
  } | null;
};

/** Catalog aspect list: the strings themselves, or `{ values, auto }` like `duration_secs`. */
export type VideoRouterAspectList = string[] | { values?: string[] | null; auto?: boolean } | null;

/** What `task_type` can ask of a model besides its default: change or continue the reference video. */
export type VideoRouterTask = "extend" | "edit";

/**
 * Which models take `task_type`, by the last part of the id. The model list does not say, so this
 * comes from POST /pricing/estimate (free; it runs the same checks as a job) on every video row with
 * a video reference, 2026-12-07. Rows not matched answered 400 task_type_not_supported: Kling 4.0,
 * H3, Magi-2, Wan 3.0 Prime, the unrestricted Wan 3.0 and Seedance 2.0 rows, and Seedance 2.0
 * Fast and Mini. Wan 3.0 edits but does not extend; HappyWan does both. A host that changes answers
 * with that 400, which the quote shows in VideoRouter's words.
 */
const TASK_RULES: { pattern: RegExp; tasks: VideoRouterTask[] }[] = [
  { pattern: /^seedance-2[.-]5(?:-.+)?$/, tasks: ["extend", "edit"] },
  { pattern: /^happywan(?:-prime)?$/, tasks: ["extend", "edit"] },
  { pattern: /^(?:alibaba-)?wan-3\.0$/, tasks: ["edit"] },
  { pattern: /^seedance-2\.0(?:-official)?$/, tasks: ["edit"] },
  { pattern: /^pika-h3-flex$/, tasks: ["edit"] },
];

/** The tasks a video model takes through `task_type`. It also needs a video reference slot. */
export function videoRouterTasks(model: Pick<VideoRouterModel, "id" | "capabilities">): VideoRouterTask[] | null {
  const videos = model.capabilities?.input_references?.videos;
  if (typeof videos !== "number" || videos < 1) return null;
  const name = model.id.trim().toLowerCase().split("/").pop() ?? "";
  return TASK_RULES.find((rule) => rule.pattern.test(name))?.tasks ?? null;
}

/** The composer controls for one VideoRouter model, built from capabilities and the rate keys. */
export type VideoRouterControls = {
  modelId: string;
  label: string;
  /** What the model makes. Missing (lists cached before #94) means video. */
  kind?: VideoRouterKind;
  /** What one rate is for: second, image, song, 1m_characters. Missing means second. */
  unit?: string | null;
  /**
   * Video: rate keys, e.g. 480p, 720p. Image: the sizes its rate card prices, as `imageSizeOptions`
   * reads them (2K, or 1024x1024/high). Null when the model has one flat rate (`*`).
   */
  resolutions: string[] | null;
  /** `auto`: the model can pick the length itself (not with a reference video). */
  duration: { min: number; max: number; step: number; auto?: boolean } | null;
  /**
   * Text-to-video and image ratios from `capabilities.aspect_ratios`. Null when the row
   * does not list any. `"auto"` is included only when that list (or `auto: true`) says so.
   */
  aspectRatios: string[] | null;
  /**
   * Reference-to-video and edit ratios from `capabilities.reference_aspect_ratios`.
   * Null when the row lists none. The text-to-video / image list is used instead.
   */
  referenceAspectRatios?: string[] | null;
  generateAudio: boolean;
  startImage: boolean;
  endImage: boolean;
  /** Most references per kind. Null when the model takes none. */
  references: { images: number; videos: number; audio: number; combined: number | null } | null;
  /** USD per second at each resolution (or `*`), before the platform fee. */
  rates: VideoRouterRates;
  /**
   * The per-second rates once a reference video is attached. That job is billed on the output
   * seconds plus the reference video's seconds, at these rates when listed, else at `rates`
   * (checked against POST /pricing/estimate on 2026-12-07). Null when the row lists none.
   */
  referenceVideoRates?: VideoRouterRates | null;
  /** What `task_type` may ask of it (`videoRouterTasks`). Null when it takes none. */
  tasks?: VideoRouterTask[] | null;
};

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown): number {
  const n = finiteNumber(value);
  return n != null && n > 0 ? Math.floor(n) : 0;
}

function cleanRates(raw: VideoRouterRates | null | undefined): VideoRouterRates {
  const rates: VideoRouterRates = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    const rate = finiteNumber(value);
    if (rate != null && rate >= 0) rates[key] = rate;
  }
  return rates;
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

/** Every model Studio runs: video, image, speech, music, and sound effects, each on its own endpoint. */
export function studioModelsFromList(data: unknown): VideoRouterModel[] {
  const list = (data as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return [];
  return list.filter((entry): entry is VideoRouterModel => {
    if (!entry || typeof entry !== "object") return false;
    const model = entry as VideoRouterModel;
    if (typeof model.id !== "string" || typeof model.type !== "string") return false;
    const endpoint = (VIDEOROUTER_ENDPOINTS as Record<string, string | undefined>)[model.type];
    return endpoint != null && model.endpoint === endpoint;
  });
}

/** Resolution order for display: by the number in the name, then by name. */
function resolutionOrder(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

function modelKind(model: Pick<VideoRouterModel, "type">): VideoRouterKind {
  const type = model.type;
  return type === "image" || type === "speech" || type === "music" || type === "sfx" ? type : "video";
}

const K_RESOLUTION = /^\d+(\.\d+)?K$/i;
const PIXEL_SIZE = /^\d+x\d+$/i;

/**
 * The size choices an image model's rate card prices. Its keys are not plain resolutions: "*"
 * (one flat rate), "2K/standard" (resolution/quality), or "1024x1024/high" (size/quality). A K
 * resolution is offered as the part before "/" (VideoRouter prices `resolution: "2K"` at the 2K
 * rate, and silently prices a raw "2K/standard" at the default). A pixel size is offered whole and
 * goes out as `size` and `quality` (`imageSizeFields`). Any other key shape is not offered.
 */
export function imageSizeOptions(rateKeys: readonly string[]): string[] {
  const options = new Set<string>();
  for (const raw of rateKeys) {
    const [head = "", quality] = raw.trim().split("/");
    if (K_RESOLUTION.test(head)) options.add(head.toUpperCase());
    else if (PIXEL_SIZE.test(head)) options.add(quality ? `${head.toLowerCase()}/${quality}` : head.toLowerCase());
  }
  return [...options].sort(resolutionOrder);
}

/** The request fields for an image size option: `resolution`, or `size` (and `quality`). Never the raw key. */
export function imageSizeFields(option: string | null | undefined): Record<string, string> {
  const [head = "", quality] = (option?.trim() ?? "").split("/");
  if (PIXEL_SIZE.test(head)) return quality ? { size: head.toLowerCase(), quality } : { size: head.toLowerCase() };
  if (K_RESOLUTION.test(head)) return { resolution: head.toUpperCase() };
  return {};
}

/**
 * Ratios a model row actually lists. Absent, empty, or an unknown shape is null.
 * `"auto"` is kept when the list includes it, and added when the row sets `auto: true`.
 * It is never added on its own.
 */
export function videoRouterAspectRatios(raw: unknown): string[] | null {
  if (raw == null) return null;
  let values: unknown[] | null = null;
  let auto = false;
  if (Array.isArray(raw)) values = raw;
  else if (typeof raw === "object") {
    const record = raw as { values?: unknown; auto?: unknown };
    if (Array.isArray(record.values)) values = record.values;
    else if (record.auto === true) values = [];
    else return null;
    auto = record.auto === true;
  } else return null;
  const ratios: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || ratios.includes(trimmed)) continue;
    ratios.push(trimmed);
  }
  if (auto && !ratios.includes("auto")) ratios.unshift("auto");
  return ratios.length > 0 ? ratios : null;
}

/**
 * Image models get the sizes their rate card prices (`imageSizeOptions`), plus aspect
 * ratios when the row lists them. Audio has neither. Video reads capabilities.
 */
export function controlsFromVideoRouterModel(model: VideoRouterModel): VideoRouterControls {
  const kind = modelKind(model);
  const caps = model.capabilities ?? {};
  const rates = cleanRates(model.pricing?.rates);
  const referenceVideoRates = cleanRates(model.pricing?.reference_video_rates);
  const resolutions = isAudioKind(kind)
    ? []
    : kind === "image"
      ? imageSizeOptions(Object.keys(rates))
      : Object.keys(rates).filter((key) => key !== "*").sort(resolutionOrder);
  const unit = typeof model.pricing?.unit === "string" && model.pricing.unit.trim() ? model.pricing.unit.trim() : null;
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
    kind,
    unit,
    resolutions: resolutions.length > 0 ? resolutions : null,
    duration:
      min != null && max != null && max >= min
        ? { min, max, step: step != null && step > 0 ? step : 1, ...(span?.auto === true ? { auto: true } : {}) }
        : null,
    aspectRatios: videoRouterAspectRatios(caps.aspect_ratios),
    referenceAspectRatios: videoRouterAspectRatios(caps.reference_aspect_ratios),
    generateAudio: caps.generate_audio === true,
    startImage: caps.start_image_url === true,
    endImage: caps.end_image_url === true,
    references:
      references && references.images + references.videos + references.audio > 0 ? references : null,
    rates,
    referenceVideoRates: Object.keys(referenceVideoRates).length > 0 ? referenceVideoRates : null,
    tasks: kind === "video" ? videoRouterTasks(model) : null,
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
  // Edit keeps the clip's length, so it sends no duration; extend reads duration_secs as the
  // seconds to add. Aspect goes out whenever the job has one, including edit: the composer
  // only sets it when that model's catalog lists it (and "auto" only when the row offers it).
  const edit = job.taskType === "edit";
  if (job.taskType) body.task_type = job.taskType;
  // "auto" holds the longest clip's price while it renders and bills the length the model picks.
  if (!edit && job.autoDuration) body.duration_secs = "auto";
  else if (!edit && job.durationSecs != null && Number.isFinite(job.durationSecs)) body.duration_secs = job.durationSecs;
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

/**
 * One image request (POST /v1/images) for one output. `n` stays 1: with more, VideoRouter answers a
 * slow job with a timeout error instead of a job id. `on_timeout` is always "handoff", never
 * "fallback" (that can charge for two jobs). A quote leaves out the wait settings.
 */
export function imageRouterBody(
  job: ProviderJob,
  settings: ProviderSettings,
  opts: { forQuote?: boolean } = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = { model: job.model.trim(), prompt: job.prompt.trim(), n: 1 };
  Object.assign(body, imageSizeFields(job.resolution));
  if (job.aspectRatio) body.aspect_ratio = job.aspectRatio;
  if (job.images.length > 0) {
    body.input_references = job.images.map((url) => ({ type: "image_url" as const, image_url: { url } }));
  }
  if (!opts.forQuote) {
    body.max_wait_sec = IMAGE_MAX_WAIT_SEC;
    body.on_timeout = "handoff";
  }
  body.provider = providerRouting(settings);
  return body;
}

/**
 * One audio request. Speech reads `input` (and a `voice` when one is set; some models have a
 * default). Music and sound effects read `prompt`, and `duration` in seconds when one is set;
 * without it the model's default applies (the estimate's notes say what it assumed).
 */
export function audioRouterBody(
  kind: "speech" | "music" | "sfx",
  job: ProviderJob,
  settings: ProviderSettings,
): Record<string, unknown> {
  const body: Record<string, unknown> = { model: job.model.trim() };
  if (kind === "speech") {
    body.input = job.prompt.trim();
    const voice = job.voice?.trim();
    if (voice) body.voice = voice;
  } else {
    body.prompt = job.prompt.trim();
    if (job.durationSecs != null && Number.isFinite(job.durationSecs) && job.durationSecs > 0) {
      body.duration = job.durationSecs;
    }
  }
  body.provider = providerRouting(settings);
  return body;
}

/** The request body for a model of this kind (the same body prices its quote). */
export function routerBodyFor(
  kind: VideoRouterKind,
  job: ProviderJob,
  settings: ProviderSettings,
  opts: { forQuote?: boolean } = {},
): Record<string, unknown> {
  if (kind === "image") return imageRouterBody(job, settings, opts);
  if (isAudioKind(kind)) return audioRouterBody(kind, job, settings);
  return videoRouterBody(job, settings);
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

function estimateNotes(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((note): note is string => typeof note === "string" && note.trim() !== "")
    .map((note) => note.trim().replace(/\.$/, ""));
}

/**
 * POST /pricing/estimate → a quote. `max_cost_usd` missing means the estimate is the most it costs.
 * `estimated_cost_usd: null` (token-billed or settled at cost) is a quote with no price, and its
 * `notes` say why; any other answer without a number is no quote at all. A priced quote keeps its
 * notes too: a reference video with no length is priced at the model's longest accepted length,
 * and the note is the only thing that says why the figure is high.
 */
export function quoteFromEstimate(data: unknown): ProviderQuote | null {
  if (!data || typeof data !== "object") return null;
  const record = data as {
    estimated_cost_usd?: unknown;
    max_cost_usd?: unknown;
    request_check?: unknown;
    notes?: unknown;
  };
  if ("estimated_cost_usd" in record && record.estimated_cost_usd === null) {
    return {
      estimateUsd: null,
      maxUsd: null,
      notes: [...estimateNotes(record.notes), ...quoteNotes(record.request_check)],
    };
  }
  const estimateUsd = finiteNumber(
    typeof record.estimated_cost_usd === "string" ? Number(record.estimated_cost_usd) : record.estimated_cost_usd,
  );
  if (estimateUsd == null || estimateUsd < 0) return null;
  const rawMax = finiteNumber(
    typeof record.max_cost_usd === "string" ? Number(record.max_cost_usd) : record.max_cost_usd,
  );
  const maxUsd = rawMax != null && rawMax >= estimateUsd ? rawMax : estimateUsd;
  return { estimateUsd, maxUsd, notes: [...estimateNotes(record.notes), ...quoteNotes(record.request_check)] };
}

/** The quote for `count` separate jobs. */
export function multiplyQuote(quote: ProviderQuote, count: number): ProviderQuote {
  const n = Math.max(1, Math.floor(count));
  const round = (value: number | null) => (value == null ? null : Math.round(value * n * 1_000_000) / 1_000_000);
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
 * the first colon ("toapis:tsk_vid_01…" → "toapis"). Without one the host is unknown: the model id is
 * what was asked for, not proof of which host ran a routed job, so it is never used.
 */
export function videoRouterHost(jobId: unknown): string | null {
  if (typeof jobId === "string") {
    const colon = jobId.indexOf(":");
    const prefix = colon > 0 ? jobId.slice(0, colon).trim() : "";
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

/** A USD amount from a header or body field, or null. */
function usdValue(raw: unknown): number | null {
  const value = finiteNumber(typeof raw === "string" && raw.trim() ? Number(raw) : raw);
  return value != null && value >= 0 ? value : null;
}

/** The real charge from `x-llmrouter-cost-usd`, fee included, or null when the header is missing. */
export function chargedFromHeaders(headers: Headers | null | undefined): number | null {
  return usdValue(headers?.get(VIDEOROUTER_COST_HEADER) ?? null);
}

/**
 * A finished image body, `{ data: [{ url } | { b64_json, media_type }], usage: { cost } }`.
 * `usage.cost` is the price before the platform fee, so `costUsd` adds the fee. The header's charge
 * replaces it when there is one (`imageCharge`).
 */
export function imageOutput(data: unknown): {
  url: string | null;
  b64: string | null;
  mediaType: string | null;
  costUsd: number | null;
} {
  const record = (data && typeof data === "object" ? data : {}) as { data?: unknown; usage?: unknown };
  const first = (Array.isArray(record.data) ? record.data[0] : null) as
    | { url?: unknown; b64_json?: unknown; media_type?: unknown }
    | null;
  const url = typeof first?.url === "string" && first.url.trim() ? first.url.trim() : null;
  const b64 = typeof first?.b64_json === "string" && first.b64_json.trim() ? first.b64_json.trim() : null;
  const mediaType =
    typeof first?.media_type === "string" && first.media_type.startsWith("image/") ? first.media_type : null;
  const usage = (record.usage && typeof record.usage === "object" ? record.usage : {}) as { cost?: unknown };
  const cost = usdValue(usage.cost);
  const costUsd = cost == null ? null : Math.round(cost * (1 + VIDEOROUTER_FEE_RATE) * 1_000_000) / 1_000_000;
  return { url, b64, mediaType, costUsd };
}

/** An image's real charge: the header when present, else `usage.cost` plus the fee. */
export function imageCharge(headers: Headers | null | undefined, data: unknown): number | null {
  return chargedFromHeaders(headers) ?? imageOutput(data).costUsd;
}

function sniffImageType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return "image/webp";
  return "image/png";
}

/** An image sent back as base64 (`b64_json`), as a file. A `data:` prefix is allowed. */
export function decodeImageBase64(b64: string, mediaType?: string | null): DownloadedResult {
  const comma = b64.startsWith("data:") ? b64.indexOf(",") : -1;
  const binary = atob(comma >= 0 ? b64.slice(comma + 1) : b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes: bytes.buffer, contentType: mediaType || sniffImageType(bytes) };
}

/**
 * GET /images/{job} → a poll: 200 finished (the same body as the POST), 202 still working, 502
 * failed and not charged. A finished image given as base64 comes back as the file itself.
 */
export function pollFromImage(
  httpStatus: number,
  data: unknown,
  jobId: string,
  headers?: Headers | null,
): ProviderPoll {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const host = videoRouterHost(typeof record.id === "string" && record.id ? record.id : jobId);
  if (httpStatus === 502) {
    return {
      status: "failed",
      resultUrl: null,
      costUsd: 0,
      error: videoRouterErrorText(record, "VideoRouter image generation failed"),
      host,
      raw: record,
    };
  }
  if (httpStatus === 202) {
    return { status: "running", resultUrl: null, costUsd: null, error: null, host, raw: record };
  }
  const out = imageOutput(record);
  const costUsd = imageCharge(headers, record);
  if (!out.url && !out.b64) {
    return {
      status: "failed",
      resultUrl: null,
      costUsd,
      error: "VideoRouter finished the image but sent no file",
      host,
      raw: record,
    };
  }
  return {
    status: "succeeded",
    resultUrl: out.url,
    costUsd,
    error: null,
    host,
    raw: record,
    ...(out.url ? {} : { file: decodeImageBase64(out.b64!, out.mediaType) }),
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

async function videoRouterSend(
  key: string,
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<Response> {
  const { idempotencyKey, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("Authorization", `Bearer ${key}`);
  if (rest.body) headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  return fetch(`${VIDEOROUTER_BASE}${path}`, { ...rest, headers });
}

async function videoRouterFetch(
  key: string,
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<unknown> {
  const res = await videoRouterSend(key, path, init);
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
  const models = studioModelsFromList(await videoRouterFetch(key, "/models"));
  modelCache.set(cacheKey, { at: Date.now(), models });
  return models;
}

/**
 * Which endpoint a job goes to. Video and image follow the mode; an audio model's list entry says
 * whether it is speech, music, or a sound effect.
 */
export async function routerKindForJob(key: string, job: ProviderJob): Promise<VideoRouterKind> {
  if (job.kind === "video") return "video";
  if (job.kind === "image") return "image";
  const listed = (await listVideoRouterModels(key)).find((model) => model.id === job.model.trim());
  const kind = listed ? modelKind(listed) : null;
  if (!isAudioKind(kind)) throw new VideoRouterError("This model is not one of VideoRouter's audio models", 400);
  return kind;
}

function endpointPath(kind: VideoRouterKind): string {
  return VIDEOROUTER_ENDPOINTS[kind].replace(/^\/v1/, "");
}

/** The job id in a 202 handoff. */
function handoffJobId(data: unknown): string {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  for (const field of ["id", "job_ref", "job_id"]) {
    const value = record[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/**
 * One image output. A 200 is the finished image (downloaded here when it is a link); a 202 hands
 * off to a job id the poll path follows.
 */
export async function runVideoRouterImage(
  key: string,
  job: ProviderJob,
  settings: ProviderSettings,
  idempotencyKey: string,
): Promise<ProviderRun> {
  const res = await videoRouterSend(key, endpointPath("image"), {
    method: "POST",
    body: JSON.stringify(imageRouterBody(job, settings)),
    idempotencyKey,
  });
  const data = await readJson(res);
  if (!res.ok) {
    throw new VideoRouterError(videoRouterErrorText(data, `VideoRouter request failed (${res.status})`), res.status);
  }
  const record = data as Record<string, unknown>;
  if (res.status === 202) {
    const jobId = handoffJobId(record);
    if (!jobId) throw new VideoRouterError("VideoRouter returned no job id", 502, { mayHaveCharged: true });
    return { status: "running", jobId, host: videoRouterHost(jobId) };
  }
  const out = imageOutput(record);
  const jobId = typeof record.id === "string" && record.id ? record.id : null;
  if (!out.url && !out.b64) {
    throw new VideoRouterError("VideoRouter finished the image but sent no file", 502, { mayHaveCharged: true });
  }
  let file: DownloadedResult | null = null;
  if (out.url) {
    // The image is paid for: a failed download keeps the link, and Studio archives it later.
    try {
      file = await downloadVideoRouterResult(out.url, "image/png");
    } catch (err) {
      console.error("videorouter image download", err instanceof Error ? err.name : "unknown");
    }
  } else {
    file = decodeImageBase64(out.b64!, out.mediaType);
  }
  return {
    status: "succeeded",
    jobId,
    file,
    resultUrl: out.url,
    costUsd: imageCharge(res.headers, record),
    host: videoRouterHost(jobId),
  };
}

/**
 * One audio output: the response body is the file, and there is no job to poll. The charge is the
 * `x-llmrouter-cost-usd` header when VideoRouter sends one; without it Studio keeps the quote. A
 * missing voice is not checked here: VideoRouter's own refusal says what the model needs.
 */
export async function runVideoRouterAudio(
  key: string,
  kind: "speech" | "music" | "sfx",
  job: ProviderJob,
  settings: ProviderSettings,
  idempotencyKey: string,
): Promise<ProviderRun> {
  const res = await videoRouterSend(key, endpointPath(kind), {
    method: "POST",
    body: JSON.stringify(audioRouterBody(kind, job, settings)),
    idempotencyKey,
  });
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok || contentType.includes("json")) {
    const data = await readJson(res);
    const status = res.ok ? 502 : res.status;
    // A 2xx with JSON instead of audio was accepted, so it may be billed.
    throw new VideoRouterError(videoRouterErrorText(data, `VideoRouter returned no audio (${res.status})`), status, {
      mayHaveCharged: res.ok,
    });
  }
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength === 0) {
    throw new VideoRouterError("VideoRouter returned an empty audio file", 502, { mayHaveCharged: true });
  }
  return {
    status: "succeeded",
    jobId: null,
    file: { bytes, contentType: contentType || "audio/mpeg" },
    resultUrl: null,
    costUsd: chargedFromHeaders(res.headers),
    host: null,
  };
}

/** Polls an image handed off after the wait. */
async function pollVideoRouterImage(key: string, jobId: string): Promise<ProviderPoll> {
  const res = await videoRouterSend(key, `${endpointPath("image")}/${encodeURIComponent(jobId)}`);
  const data = await readJson(res);
  if (!res.ok && res.status !== 502) {
    throw new VideoRouterError(videoRouterErrorText(data, `VideoRouter request failed (${res.status})`), res.status);
  }
  return pollFromImage(res.status, data, jobId, res.headers);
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
      created.push({ jobId: id, status: studioStatus(data.status), host: videoRouterHost(id) });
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

/** Downloads a finished file. The key is never sent: output URLs are public CDN links. */
export async function downloadVideoRouterResult(
  url: string,
  fallbackType = "video/mp4",
): Promise<DownloadedResult> {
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
      contentType: res.headers.get("content-type") || fallbackType,
    };
  }
  throw new VideoRouterError("VideoRouter result redirected too many times", 502);
}

/**
 * VideoRouter's model list does not say which image models read reference images, and its price
 * check does not either, so Image → Image says so plainly before anything is sent.
 */
export const IMAGE_REFERENCE_NOTE =
  "VideoRouter does not list which image models use reference images; this one may ignore them";

export const videoRouterProvider: Provider = {
  id: "videorouter",
  label: PROVIDER_LABELS.videorouter,
  kinds: ["image", "video", "audio"],
  canCancel: false,
  quotes: true,
  maxCount: VIDEOROUTER_MAX_COUNT,
  billingUrl: VIDEOROUTER_BILLING_URL,
  listModels: async (key) => (await listVideoRouterModels(key)).map(controlsFromVideoRouterModel),
  quote: async (key, job, settings) => {
    const kind = await routerKindForJob(key, job);
    const quote = quoteFromEstimate(
      await videoRouterFetch(key, "/pricing/estimate", {
        method: "POST",
        body: JSON.stringify(routerBodyFor(kind, job, settings, { forQuote: true })),
      }),
    );
    if (!quote || kind !== "image" || job.images.length === 0) return quote;
    return { ...quote, notes: [...quote.notes, IMAGE_REFERENCE_NOTE] };
  },
  enqueue: (key, job, settings) => enqueueVideoRouterJobs(key, job as ProviderJob, settings),
  answersInline: (job) => job.kind !== "video",
  run: async (key, job, settings, idempotencyKey) => {
    const kind = await routerKindForJob(key, job);
    if (kind === "image") return runVideoRouterImage(key, job, settings, idempotencyKey);
    if (isAudioKind(kind)) return runVideoRouterAudio(key, kind, job, settings, idempotencyKey);
    throw new VideoRouterError("Video jobs are queued, not run inline", 400);
  },
  // A 5xx (including an unknown id, which returned 500 in testing) throws, and the poll path
  // counts it like an Oxen poll failure instead of failing the job.
  poll: async (key, jobId, context) => {
    if (isInlineJobId(jobId)) return pollInline(jobId, PROVIDER_LABELS.videorouter);
    if (context?.kind === "image") return pollVideoRouterImage(key, jobId);
    return pollFromVideo(await videoRouterFetch(key, `/videos/${encodeURIComponent(jobId)}`), jobId);
  },
  balance: async (key) => balanceFromResponse(await videoRouterFetch(key, "/balance")),
  download: (_key, url) => downloadVideoRouterResult(url),
};
