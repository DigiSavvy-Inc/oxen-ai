import { providerDisplayLabel, type ProviderId, type ProviderSettings } from "../../worker/providers/types";
import { PROVIDER_REFS_MAX } from "../../worker/providers/job";
import { imageSizeOptions, VIDEOROUTER_FEE_RATE, type VideoRouterControls } from "../../worker/providers/videorouter";
import type { DurationControl, GenerationMode, MediaSlot, ModelControls, OxenModel } from "./api";

export { providerDisplayLabel };
export type { ProviderId, ProviderSettings, VideoRouterControls };

/** A provider as Settings and the composer see it. Never the key. */
export type ProviderSummary = {
  id: ProviderId;
  label: string;
  hasKey: boolean;
  keyUnreadable: boolean;
  settings: ProviderSettings;
  kinds: string[];
  canCancel: boolean;
  /** True when a job is never sent without this provider's quote. */
  quotes: boolean;
  maxCount: number;
};

export type ProviderQuote = {
  /** Null when the price is only known after the job (token-billed or settled at cost). */
  estimateUsd: number | null;
  maxUsd: number | null;
  notes: string[];
  count?: number;
};

const VIDEO_MODES: GenerationMode[] = ["text-to-video", "reference-to-video", "video-to-video"];
const IMAGE_MODES: GenerationMode[] = ["text-to-image", "image-to-image"];

/** The provider kind a mode runs as. Chat is Oxen only. */
function modeProviderKind(mode: GenerationMode | null): "image" | "video" | "audio" | null {
  if (!mode) return null;
  if (VIDEO_MODES.includes(mode)) return "video";
  if (IMAGE_MODES.includes(mode)) return "image";
  if (mode === "text-to-audio") return "audio";
  return null;
}

/** A provider model's kind; lists cached before #94 had only video. */
function controlsKind(controls: Pick<VideoRouterControls, "kind">): NonNullable<VideoRouterControls["kind"]> {
  return controls.kind ?? "video";
}

function isAudioModel(controls: Pick<VideoRouterControls, "kind">): boolean {
  const kind = controlsKind(controls);
  return kind === "speech" || kind === "music" || kind === "sfx";
}

/** Speech models read a voice id, so the composer shows a Voice field for them. It may stay empty. */
export function providerTakesVoice(controls: Pick<VideoRouterControls, "kind"> | null | undefined): boolean {
  return controls?.kind === "speech";
}

/**
 * Speech models with no default voice. VideoRouter's docs name MiniMax and ElevenLabs; OpenAI,
 * Gemini, and Kokoro speak without one. Any other refusal for a missing voice comes back on the job
 * in VideoRouter's own words.
 */
const VOICE_REQUIRED = /minimax|eleven[\s_-]?labs/i;

export function providerRequiresVoice(
  controls: Pick<VideoRouterControls, "kind" | "modelId" | "label"> | null | undefined,
): boolean {
  return providerTakesVoice(controls) && VOICE_REQUIRED.test(`${controls?.modelId ?? ""} ${controls?.label ?? ""}`);
}

/** Why Generate waits on a speech model that needs a voice, or null. */
export function providerVoiceBlock(
  controls: Pick<VideoRouterControls, "kind" | "modelId" | "label"> | null | undefined,
  voice: string,
): string | null {
  return providerRequiresVoice(controls) && !voice.trim()
    ? "This speech model needs a voice. Enter the voice id under Audio and advanced."
    : null;
}

/**
 * Music and sound-effect models read a length in seconds. The model list states no range, so the
 * field is optional: empty sends none and the model's default applies (the quote notes say what).
 */
export function providerTakesLength(controls: Pick<VideoRouterControls, "kind"> | null | undefined): boolean {
  return controls?.kind === "music" || controls?.kind === "sfx";
}

/** A length worth sending: a positive number of seconds, else undefined (the model's default). */
export function audioLengthToSend(value: string): number | undefined {
  const seconds = Number(value.trim());
  return value.trim() && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/**
 * A generation charge in dollars. A few cents keep a third decimal so $0.013 does not read as $0.01.
 * Under a cent, two figures that mean something, so $0.0002 does not read as $0.000 or free.
 */
export function formatChargeUsd(amount: number): string {
  const size = Math.abs(amount);
  if (size > 0 && size < 0.00995) {
    const digits = Math.min(8, 1 - Math.floor(Math.log10(size)));
    return `$${amount.toFixed(digits)}`;
  }
  return `$${amount.toFixed(size < 0.1 && amount !== 0 ? 3 : 2)}`;
}

/**
 * "about $0.99", or "about $0.99, up to about $1.55" when the job could cost more. A provider's
 * quote is an estimate, not a ceiling: the real charge is recorded after the job (a live
 * VideoRouter job quoted $0.013 was charged $0.019). With no estimate, the price is only known
 * after the job, and the label says so instead of a number.
 */
export function quoteLabel(quote: Pick<ProviderQuote, "estimateUsd" | "maxUsd">): string {
  if (quote.estimateUsd == null) return "price known after the job";
  const low = formatChargeUsd(quote.estimateUsd);
  const high = formatChargeUsd(Math.max(quote.maxUsd ?? quote.estimateUsd, quote.estimateUsd));
  return high !== low ? `about ${low}, up to about ${high}` : `about ${low}`;
}

/** True when the real charge is more than a cent, or more than 5%, away from the quote. */
export function chargeDiffersFromQuote(quoted: number, charged: number): boolean {
  const gap = Math.abs(charged - quoted);
  return gap > 0.01 || (quoted > 0 ? gap / quoted > 0.05 : gap > 0);
}

/**
 * The small provider text on a job record (Jobs, History, peek, Spend). A job that did not run on
 * Oxen is always named, even after its key is removed; an Oxen job is named only for people with
 * more than one provider key.
 */
export function recordProviderLabel(
  provider: ProviderId | string | null | undefined,
  host: string | null | undefined,
  namesOn: boolean,
): string | null {
  const id = provider ?? "oxen";
  if (id === "oxen" && !namesOn) return null;
  return providerDisplayLabel(id, host);
}

/** While a job runs, where: "Running on VideoRouter". Null for Oxen with one key, so nothing changes. */
export function runningOnLabel(provider: ProviderId | string | null | undefined, namesOn: boolean): string | null {
  const label = recordProviderLabel(provider, null, namesOn);
  return label ? `Running on ${label}` : null;
}

/**
 * A job's cost text: the real charge once known (with the quote too when they differ, "Quoted
 * $0.013 · Charged $0.019"), else the estimate and, when higher, the maximum.
 */
export function recordCostLabel(cost: { estimate: number | null; max?: number | null; actual?: number | null }): string | null {
  if (cost.actual != null) {
    return cost.estimate != null && chargeDiffersFromQuote(cost.estimate, cost.actual)
      ? `Quoted ${formatChargeUsd(cost.estimate)} · Charged ${formatChargeUsd(cost.actual)}`
      : `${formatChargeUsd(cost.actual)} charged`;
  }
  if (cost.estimate == null) return null;
  // A recorded maximum means a provider quoted it, and a quote is an estimate.
  return cost.max != null
    ? quoteLabel({ estimateUsd: cost.estimate, maxUsd: Math.max(cost.max, cost.estimate) })
    : formatChargeUsd(cost.estimate);
}

const SETTLED_STATUSES = new Set(["succeeded", "failed", "cancelled"]);

/**
 * How long after a video finishes to keep asking VideoRouter. `cost_usd` can land a few
 * seconds after the file, and sometimes not for a couple of minutes.
 */
export const VIDEO_CHARGE_RETRY_SEC = 120;

/**
 * A finished row whose real charge is still missing. Opening it asks the provider.
 * Oxen’s bill is on generation details. A VideoRouter video’s `cost_usd` is on the job,
 * and it often arrives after Studio has already saved the file and stopped polling.
 * An image or audio row already carries its charge from the call that made the file.
 */
export function generationNeedsChargeLookup(item: {
  status: string;
  actualCostUsd?: number | null;
  provider?: string | null;
  mediaType?: string | null;
}): boolean {
  if (!SETTLED_STATUSES.has(item.status) || item.actualCostUsd != null) return false;
  const provider = item.provider ?? "oxen";
  if (provider === "oxen") return true;
  return provider === "videorouter" && item.mediaType === "video";
}

/**
 * Ask again only while a just-finished VideoRouter video can still be waiting on `cost_usd`.
 * An older video gets the one lookup from opening it; a missing charge stays unknown.
 */
export function videoChargeLookupShouldRetry(
  item: {
    provider?: string | null;
    mediaType?: string | null;
    actualCostUsd?: number | null;
    updatedAt: number;
  },
  nowSec: number,
): boolean {
  if (item.actualCostUsd != null) return false;
  if ((item.provider ?? "oxen") !== "videorouter" || item.mediaType !== "video") return false;
  return nowSec - item.updatedAt < VIDEO_CHARGE_RETRY_SEC;
}

/** One generation's provider text for History, with the real charge once known. The library detail keeps the charge on its Cost line. */
export function generationProviderText(
  generation: { provider?: string | null; providerHost?: string | null; actualCostUsd?: number | null },
  namesOn: boolean,
): string | null {
  const who = recordProviderLabel(generation.provider, generation.providerHost, namesOn);
  if (!who) return null;
  return generation.actualCostUsd != null ? `${who} · ${formatChargeUsd(generation.actualCostUsd)} charged` : who;
}

/** The provider's name when every item ran on the same provider other than Oxen; null otherwise. */
export function elsewhereLabel(items: readonly { provider?: string | null }[]): string | null {
  const first = items[0]?.provider;
  if (!first || first === "oxen") return null;
  return items.every((item) => item.provider === first) ? providerDisplayLabel(first) : null;
}

export function providersWithKeys(providers: readonly ProviderSummary[]): ProviderSummary[] {
  return providers.filter((provider) => provider.hasKey);
}

/** Provider names show only for people with more than one key; one key keeps Studio unchanged. */
export function showProviderNames(providers: readonly ProviderSummary[]): boolean {
  return providersWithKeys(providers).length > 1;
}

/**
 * The provider switch shows for an image, video, or audio mode when more than one provider that
 * runs that kind has a key. Chat stays on Oxen.
 */
export function providerChoices(
  providers: readonly ProviderSummary[],
  mode: GenerationMode | null,
): ProviderSummary[] {
  const kind = modeProviderKind(mode);
  if (!kind || !showProviderNames(providers)) return [];
  const choices = providersWithKeys(providers).filter((provider) => provider.kinds.includes(kind));
  return choices.length > 1 ? choices : [];
}

/** The provider a run uses: the chosen one when it still applies, else Oxen. */
export function effectiveProvider(
  chosen: ProviderId,
  providers: readonly ProviderSummary[],
  mode: GenerationMode | null,
): ProviderId {
  if (chosen === "oxen") return "oxen";
  return providerChoices(providers, mode).some((provider) => provider.id === chosen) ? chosen : "oxen";
}

/**
 * A video row that only continues or re-times a clip it is given: extend and motion-control rows
 * list one reference video and no images or start frame. With no clip they can only fail, so Text →
 * Video does not offer them.
 */
export function needsSourceVideo(
  controls: Pick<VideoRouterControls, "startImage" | "references"> & Partial<Pick<VideoRouterControls, "kind">>,
): boolean {
  const refs = controls.references;
  return (
    controlsKind(controls) === "video" && !controls.startImage && refs != null && refs.videos > 0 && refs.images === 0
  );
}

export type ProviderTask = "auto" | "extend" | "edit";
export const PROVIDER_TASKS: ProviderTask[] = ["auto", "extend", "edit"];

/**
 * How a VideoRouter model does a task: "task" sends `task_type` (Seedance 2.5, HappyWan, and Wan 3.0
 * for edit), "model" means the model is the task itself (an extend-only row such as flux-3-extend,
 * which takes the clip as its one reference), null means it cannot. Auto is every model.
 */
export function providerTaskSupport(
  controls: Pick<VideoRouterControls, "modelId" | "startImage" | "references"> &
    Partial<Pick<VideoRouterControls, "kind" | "tasks">>,
  task: ProviderTask,
): "task" | "model" | null {
  if (task === "auto") return "model";
  if (controls.tasks?.includes(task)) return "task";
  if (task === "extend" && needsSourceVideo(controls) && /extend/i.test(controls.modelId)) return "model";
  return null;
}

function supportsMode(controls: VideoRouterControls, mode: GenerationMode | null): boolean {
  const kind = controlsKind(controls);
  // Image models list no capabilities, so each one is offered for both image modes. Nothing says
  // which read references, and the quote says so plainly in Image → Image (IMAGE_REFERENCE_NOTE).
  if (kind === "image") return mode === "text-to-image" || mode === "image-to-image";
  if (kind !== "video") return mode === "text-to-audio";
  switch (mode) {
    case "text-to-video":
      return !needsSourceVideo(controls);
    case "reference-to-video":
      return controls.startImage || (controls.references?.images ?? 0) > 0;
    case "video-to-video":
      return (controls.references?.videos ?? 0) > 0;
    default:
      return false;
  }
}

/** A provider's models as model-menu entries for this mode. */
export function providerModelEntries(models: readonly VideoRouterControls[], mode: GenerationMode | null): OxenModel[] {
  return models
    .filter((controls) => supportsMode(controls, mode))
    .map((controls) => {
      const kind = controlsKind(controls);
      const input =
        kind === "image"
          ? ["text", "image"]
          : kind === "video"
            ? [
                "text",
                ...(controls.startImage || (controls.references?.images ?? 0) > 0 ? ["image"] : []),
                ...((controls.references?.videos ?? 0) > 0 ? ["video"] : []),
              ]
            : ["text"];
      return {
        id: controls.modelId,
        display_name: controls.label,
        capabilities: { input, output: [kind === "video" || kind === "image" ? kind : "audio"] },
        pricing: null,
      };
    });
}

/** Controls with nothing the rate card names. Aspect is the catalog list, or null when the row has none. */
function plainControls(controls: VideoRouterControls, slots: MediaSlot[], aspectRatios: string[] | null): ModelControls {
  return {
    modelId: controls.modelId,
    aspectRatios,
    duration: null,
    seed: false,
    generateAudio: false,
    generateAudioDefault: null,
    quality: null,
    resolution: controls.resolutions,
    resolutionField: "resolution",
    outputFormat: null,
    background: null,
    safetyTolerance: null,
    safetyChecker: null,
    moderation: null,
    slots,
    // Only a cited file is sent (@Image1), the same rule as video references.
    mentions: slots.length > 0,
    mentionKinds: slots.map((slot) => slot.kind as "image" | "video" | "audio"),
    pricing: null,
    frames: null,
  };
}

/**
 * Length for a VideoRouter video row. A row that can pick its own length gets a list, Auto first,
 * then each second; it still starts at the shortest, so nobody holds the longest clip's price by
 * accident.
 */
export function providerDurationControl(duration: VideoRouterControls["duration"]): DurationControl | null {
  if (!duration) return null;
  if (!duration.auto) return { kind: "int", min: duration.min, max: duration.max, step: duration.step };
  const values = ["auto"];
  for (let s = duration.min; s <= duration.max; s += duration.step) values.push(String(s));
  return { kind: "enum", values, defaultValue: String(duration.min) };
}

/**
 * Aspect choices for this mode, from the catalog only.
 * Reference-to-video and video edit use `referenceAspectRatios` when that list has entries.
 * Otherwise the text-to-video or image list is used. Null when the row offers none.
 */
export function providerAspectRatios(
  controls: Pick<VideoRouterControls, "aspectRatios"> & { referenceAspectRatios?: string[] | null },
  mode: GenerationMode | null,
): string[] | null {
  const referenceMode = mode === "reference-to-video" || mode === "video-to-video";
  const reference = controls.referenceAspectRatios;
  if (referenceMode && reference && reference.length > 0) return reference;
  return controls.aspectRatios && controls.aspectRatios.length > 0 ? controls.aspectRatios : null;
}

/**
 * The composer's controls for a VideoRouter model, in the shape Oxen models use, so the existing
 * toolbar shows resolution, duration, aspect ratio, audio, frames, and reference slots. Price comes
 * from the quote, not from schema pricing. An image model shows its rate-card resolutions, the
 * aspect ratios its row lists, and, in Image → Image, a required image slot. An audio model shows
 * nothing beyond the prompt (and the voice, for speech).
 */
export function providerModelControls(controls: VideoRouterControls, mode: GenerationMode | null = null): ModelControls {
  if (isAudioModel(controls)) return plainControls({ ...controls, resolutions: null }, [], null);
  if (controlsKind(controls) === "image") {
    const slots: MediaSlot[] =
      mode === "image-to-image"
        ? [
            {
              field: "input_images",
              kind: "image",
              required: true,
              // The model list states no limit; this is Studio's own per-job cap.
              maxItems: PROVIDER_REFS_MAX,
              asArray: true,
            },
          ]
        : [];
    return plainControls(controls, slots, providerAspectRatios(controls, mode));
  }
  const refs = controls.references;
  const slots: MediaSlot[] = [];
  if (refs && refs.images > 0) {
    slots.push({ field: "input_images", kind: "image", required: false, maxItems: refs.images, asArray: true });
  }
  if (refs && refs.videos > 0) {
    slots.push({ field: "input_videos", kind: "video", required: false, maxItems: refs.videos, asArray: true });
  }
  if (refs && refs.audio > 0) {
    slots.push({ field: "input_audios", kind: "audio", required: false, maxItems: refs.audio, asArray: true });
  }
  const frames = controls.startImage || controls.endImage;
  return {
    modelId: controls.modelId,
    aspectRatios: providerAspectRatios(controls, mode),
    duration: providerDurationControl(controls.duration),
    seed: false,
    generateAudio: controls.generateAudio,
    generateAudioDefault: controls.generateAudio ? true : null,
    quality: null,
    resolution: controls.resolutions,
    resolutionField: "resolution",
    outputFormat: null,
    background: null,
    safetyTolerance: null,
    safetyChecker: null,
    moderation: null,
    slots,
    // References are cited by number (@Image1), and only a cited file is sent.
    mentions: slots.length > 0,
    mentionKinds: slots.map((slot) => slot.kind as "image" | "video" | "audio"),
    pricing: null,
    frames: frames ? { references: slots.some((slot) => slot.kind === "image"), firstFace: false, lastFace: false } : null,
    // Edit keeps the clip's length, so Length reads Auto (the worker sends no duration for it).
    durationLock: controls.tasks?.includes("edit") ? { value: "", tasks: ["edit"] } : null,
  };
}

/** VideoRouter adds this to every job, on top of the rate. */
export { VIDEOROUTER_FEE_RATE };

/**
 * What a model would cost for the current settings, and the settings the figure is for. A video
 * is priced for its seconds; anything else (`per`) for one image or song × the count, or per
 * second of sound or per 1,000 characters of speech, where the length is not known up front.
 */
export type ModelPrice = {
  usd: number;
  seconds: number | null;
  resolution: string | null;
  /**
   * With a reference video attached: USD (fee included, per output) for each second of that video,
   * which is billed on top of the output seconds. Studio does not know the clip's length here.
   */
  perReferenceSecond?: number;
  per?: "image" | "song" | "second" | "1,000 characters";
  count?: number;
};

/** Image and audio prices run well under a cent, so keep millionths of a dollar. */
const round4 = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

/** Rates that price something: finite and not negative. A free model ($0) is a price, and sorts first. */
function pricedRates(rates: VideoRouterControls["rates"] | undefined): [string, number][] {
  return Object.entries(rates ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0,
  );
}

function cheapestRate(rates: [string, number][]): [string, number] | undefined {
  return [...rates].sort((a, b) => a[1] - b[1])[0];
}

/**
 * A model's price from its own rate card, for the model menu. It uses the duration and resolution
 * set in the composer when the model allows them. A duration outside the model's range is brought
 * inside it, and a resolution the model lacks falls back to its cheapest one, so the figure is
 * always for a job the model can run. The label names the seconds and resolution it used. Image,
 * song, sound-effect, and speech rates (#94) are priced per their unit; an unknown unit has none.
 */
export function providerModelPrice(
  controls: Pick<VideoRouterControls, "rates" | "duration"> &
    Partial<Pick<VideoRouterControls, "kind" | "unit" | "referenceVideoRates">>,
  opts: { duration: unknown; resolution: string; count: number; referenceVideo?: boolean },
): ModelPrice | null {
  const kind = controls.kind ?? "video";
  if (kind !== "video") {
    const rates = pricedRates(controls.rates);
    if (rates.length === 0) return null;
    // An image size option (2K, 1024x1024/high) stands for the rate keys it was read from.
    const sizeOf = (key: string) => (key === "*" ? null : (imageSizeOptions([key])[0] ?? null));
    const asked =
      kind === "image" && opts.resolution
        ? cheapestRate(rates.filter(([key]) => sizeOf(key) === opts.resolution))
        : undefined;
    const flat = rates.find(([key]) => key === "*");
    const [key, rate] = asked ?? flat ?? cheapestRate(rates)!;
    const resolution = kind === "image" ? sizeOf(key) : null;
    const count = Math.max(1, Math.floor(opts.count) || 1);
    const fee = 1 + VIDEOROUTER_FEE_RATE;
    switch (controls.unit) {
      case "image":
      case "song":
        return { usd: round4(rate * fee * count), seconds: null, resolution, per: controls.unit, count };
      case "second":
        return { usd: round4(rate * fee), seconds: null, resolution, per: "second" };
      case "1m_characters":
        return { usd: round4((rate / 1000) * fee), seconds: null, resolution, per: "1,000 characters" };
      default:
        return null;
    }
  }
  // A reference video switches the job to the reference rate card when the row lists one.
  const refCard = opts.referenceVideo ? pricedRates(controls.referenceVideoRates ?? undefined) : [];
  const rates = refCard.length > 0 ? refCard : pricedRates(controls.rates);
  if (rates.length === 0) return null;
  const asked = rates.find(([key]) => key === opts.resolution);
  const flat = rates.find(([key]) => key === "*");
  const cheapest = cheapestRate(rates.filter(([key]) => key !== "*"));
  const [key, rate] = asked ?? flat ?? cheapest ?? rates[0]!;
  const wanted = typeof opts.duration === "string" ? Number(opts.duration) : opts.duration;
  let seconds = typeof wanted === "number" && Number.isFinite(wanted) && wanted > 0 ? wanted : 5;
  // Auto holds the longest clip's price while it renders, so the menu shows that most.
  if (opts.duration === "auto" && controls.duration?.auto) seconds = controls.duration.max;
  if (controls.duration) seconds = Math.min(Math.max(seconds, controls.duration.min), controls.duration.max);
  const count = Math.max(1, Math.floor(opts.count) || 1);
  const total = rate * seconds * (1 + VIDEOROUTER_FEE_RATE) * count;
  return {
    usd: Math.round(total * 10_000) / 10_000,
    seconds,
    resolution: key === "*" ? null : key,
    ...(opts.referenceVideo ? { perReferenceSecond: round4(rate * (1 + VIDEOROUTER_FEE_RATE)) } : {}),
  };
}

/**
 * "about $2.64 · 30s · 480p", "about $0.080 · 2 images · 2K", "about $0.020 per second". The same
 * "about" as the Generate button: a rate card is not a bill.
 */
export function providerModelPriceLabel(price: ModelPrice): string {
  if (price.per) {
    const many = (price.per === "image" || price.per === "song") && (price.count ?? 1) > 1;
    const parts = many
      ? [`about ${formatChargeUsd(price.usd)}`, `${price.count} ${price.per}s`]
      : [`about ${formatChargeUsd(price.usd)} per ${price.per}`];
    if (price.resolution) parts.push(price.resolution);
    return parts.join(" · ");
  }
  const parts = [`about ${formatChargeUsd(price.usd)}`, `${price.seconds}s`];
  if (price.resolution) parts.push(price.resolution);
  if (price.perReferenceSecond != null) parts.push(`+ ${formatChargeUsd(price.perReferenceSecond)}/s of ref video`);
  return parts.join(" · ");
}

/** What a video row takes, for the menu: "30 img · 10 vid · 10 aud", or "first/last frame". */
export function providerModelLimits(
  controls: Pick<VideoRouterControls, "references" | "startImage" | "endImage"> & Partial<Pick<VideoRouterControls, "kind">>,
): string | null {
  if (controlsKind(controls) !== "video") return null;
  const refs = controls.references;
  if (refs) {
    const parts = [
      refs.images > 0 ? `${refs.images} img` : null,
      refs.videos > 0 ? `${refs.videos} vid` : null,
      refs.audio > 0 ? `${refs.audio} aud` : null,
    ].filter((part): part is string => Boolean(part));
    if (parts.length > 0) return parts.join(" · ");
  }
  if (controls.startImage && controls.endImage) return "first/last frame";
  if (controls.startImage) return "first frame";
  return null;
}

export type AttachedCounts = { image: number; video: number; audio: number };

/**
 * Why a video row cannot take what is attached now, or null when it can. A file the model cannot
 * take is skipped at Generate, so the menu says so before the pick. A frames-only row takes two
 * images (first and last frame).
 */
export function providerModelMisfit(
  controls: Pick<VideoRouterControls, "references" | "startImage" | "endImage"> & Partial<Pick<VideoRouterControls, "kind">>,
  attached: AttachedCounts,
): string | null {
  if (controlsKind(controls) !== "video") return null;
  const refs = controls.references;
  const frameImages = controls.startImage ? (controls.endImage ? 2 : 1) : 0;
  const caps = {
    image: Math.max(refs?.images ?? 0, frameImages),
    video: refs?.videos ?? 0,
    audio: refs?.audio ?? 0,
  };
  const words = { image: ["image", "images"], video: ["video", "videos"], audio: ["audio", "audio"] } as const;
  for (const kind of ["video", "audio", "image"] as const) {
    const have = attached[kind];
    if (have === 0 || have <= caps[kind]) continue;
    if (caps[kind] === 0) return `Takes no ${words[kind][1]}`;
    return `Takes ${caps[kind]} ${words[kind][caps[kind] === 1 ? 0 : 1]} at most`;
  }
  return null;
}

/** Rows that take what is attached first; the rest keep their order after them. */
export function sortFittingFirst<T extends { id: string }>(
  models: readonly T[],
  misfit: (id: string) => string | null,
): T[] {
  const fit = models.filter((model) => !misfit(model.id));
  return fit.length === models.length ? [...models] : [...fit, ...models.filter((model) => misfit(model.id))];
}

/** Cheapest first. Models with no price go last. Ties keep the order they came in. */
export function sortModelsByPrice<T extends { id: string }>(
  models: readonly T[],
  prices: ReadonlyMap<string, ModelPrice | null>,
): T[] {
  return models
    .map((model, index) => ({ model, index, usd: prices.get(model.id)?.usd ?? null }))
    .sort((a, b) => {
      if (a.usd == null && b.usd == null) return a.index - b.index;
      if (a.usd == null) return 1;
      if (b.usd == null) return -1;
      return a.usd - b.usd || a.index - b.index;
    })
    .map((entry) => entry.model);
}
