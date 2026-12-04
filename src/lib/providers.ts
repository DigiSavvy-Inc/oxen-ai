import { providerDisplayLabel, type ProviderId, type ProviderSettings } from "../../worker/providers/types";
import { PROVIDER_REFS_MAX } from "../../worker/providers/job";
import { imageSizeOptions, VIDEOROUTER_FEE_RATE, type VideoRouterControls } from "../../worker/providers/videorouter";
import type { GenerationMode, MediaSlot, ModelControls, OxenModel } from "./api";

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
    ? "This speech model needs a voice. Enter the voice id next to Count."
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
 * Dollars and cents; a few cents or less keep a third decimal so $0.013 does not read as $0.01.
 * Under a cent, two figures that mean something, so $0.0002 does not read as $0.000 or free.
 */
function usd(amount: number): string {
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
  const low = usd(quote.estimateUsd);
  const high = usd(Math.max(quote.maxUsd ?? quote.estimateUsd, quote.estimateUsd));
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
      ? `Quoted ${usd(cost.estimate)} · Charged ${usd(cost.actual)}`
      : `${usd(cost.actual)} charged`;
  }
  if (cost.estimate == null) return null;
  // A recorded maximum means a provider quoted it, and a quote is an estimate.
  return cost.max != null
    ? quoteLabel({ estimateUsd: cost.estimate, maxUsd: Math.max(cost.max, cost.estimate) })
    : usd(cost.estimate);
}

/** One generation's provider text for History and the peek, with the real charge once known. */
export function generationProviderText(
  generation: { provider?: string | null; providerHost?: string | null; actualCostUsd?: number | null },
  namesOn: boolean,
): string | null {
  const who = recordProviderLabel(generation.provider, generation.providerHost, namesOn);
  if (!who) return null;
  return generation.actualCostUsd != null ? `${who} · ${usd(generation.actualCostUsd)} charged` : who;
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

function supportsMode(controls: VideoRouterControls, mode: GenerationMode | null): boolean {
  const kind = controlsKind(controls);
  // Image models list no capabilities, so each one is offered for both image modes. Nothing says
  // which read references, and the quote says so plainly in Image → Image (IMAGE_REFERENCE_NOTE).
  if (kind === "image") return mode === "text-to-image" || mode === "image-to-image";
  if (kind !== "video") return mode === "text-to-audio";
  // Upscalers (priced `variable`) take no prompt and are not a feature here: never offered.
  if (controls.unit === "variable") return false;
  // An edit model changes one clip, so it is only offered where a video is attached.
  if (controls.sourceVideo) return mode === "video-to-video";
  switch (mode) {
    case "text-to-video":
      return true;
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
                ...(controls.sourceVideo || controls.startImage || (controls.references?.images ?? 0) > 0
                  ? ["image"]
                  : []),
                ...(controls.sourceVideo || (controls.references?.videos ?? 0) > 0 ? ["video"] : []),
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

/** Controls with nothing to set: an audio model, or an image model in Text → Image. */
function plainControls(controls: VideoRouterControls, slots: MediaSlot[]): ModelControls {
  return {
    modelId: controls.modelId,
    aspectRatios: null,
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
 * The composer's controls for a VideoRouter model, in the shape Oxen models use, so the existing
 * toolbar shows resolution, duration, aspect ratio, audio, frames, and reference slots. Price comes
 * from the quote, not from schema pricing. Image and audio models list no capabilities: an image
 * model shows its rate-card resolutions and, in Image → Image, a required image slot; an audio
 * model shows nothing beyond the prompt (and the voice, for speech).
 */
export function providerModelControls(controls: VideoRouterControls, mode: GenerationMode | null = null): ModelControls {
  if (isAudioModel(controls)) return plainControls({ ...controls, resolutions: null }, []);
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
    return plainControls(controls, slots);
  }
  if (controls.sourceVideo) {
    // An edit model: exactly one clip, always sent (video is not a citable kind, so the rule that
    // only cited files go out never holds it back), and images it may read, cited like any other.
    // No duration or aspect ratio: the output follows the clip. Image limits are VideoRouter's to
    // state; its 400 is shown in its own words.
    return {
      ...plainControls(controls, [
        { field: "input_videos", kind: "video", required: true, maxItems: 1, asArray: true },
        { field: "input_images", kind: "image", required: false, maxItems: PROVIDER_REFS_MAX, asArray: true },
      ]),
      mentionKinds: ["image"],
      generateAudio: controls.generateAudio,
      generateAudioDefault: controls.generateAudio ? true : null,
      sourceVideo: true,
    };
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
    aspectRatios: controls.aspectRatios,
    // A model that lists its lengths (`duration_secs.values`) offers only those.
    duration: controls.durationValues?.length
      ? { kind: "enum", values: controls.durationValues.map(String) }
      : controls.duration
        ? { kind: "int", min: controls.duration.min, max: controls.duration.max, step: controls.duration.step }
        : null,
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
    Partial<Pick<VideoRouterControls, "kind" | "unit" | "durationValues" | "sourceVideo">>,
  opts: { duration: unknown; resolution: string; count: number },
): ModelPrice | null {
  const kind = controls.kind ?? "video";
  if (kind === "video" && controls.sourceVideo) {
    // An edit model is billed on the clip's seconds, which the menu does not know: its rate.
    const rates = pricedRates(controls.rates);
    const [key, rate] =
      rates.find(([entry]) => entry === opts.resolution) ??
      rates.find(([entry]) => entry === "*") ??
      cheapestRate(rates) ??
      [];
    if (key == null || rate == null) return null;
    return {
      usd: round4(rate * (1 + VIDEOROUTER_FEE_RATE)),
      seconds: null,
      resolution: key === "*" ? null : key,
      per: "second",
    };
  }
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
  const rates = pricedRates(controls.rates);
  if (rates.length === 0) return null;
  const asked = rates.find(([key]) => key === opts.resolution);
  const flat = rates.find(([key]) => key === "*");
  const cheapest = cheapestRate(rates.filter(([key]) => key !== "*"));
  const [key, rate] = asked ?? flat ?? cheapest ?? rates[0]!;
  const wanted = typeof opts.duration === "string" ? Number(opts.duration) : opts.duration;
  let seconds = typeof wanted === "number" && Number.isFinite(wanted) && wanted > 0 ? wanted : 5;
  const listed = controls.durationValues ?? [];
  if (listed.length > 0) {
    seconds = listed.reduce((best, value) => (Math.abs(value - seconds) < Math.abs(best - seconds) ? value : best));
  } else if (controls.duration) {
    seconds = Math.min(Math.max(seconds, controls.duration.min), controls.duration.max);
  }
  const count = Math.max(1, Math.floor(opts.count) || 1);
  const total = rate * seconds * (1 + VIDEOROUTER_FEE_RATE) * count;
  return { usd: Math.round(total * 10_000) / 10_000, seconds, resolution: key === "*" ? null : key };
}

/**
 * "about $2.64 · 30s · 480p", "about $0.080 · 2 images · 2K", "about $0.020 per second". The same
 * "about" as the Generate button: a rate card is not a bill.
 */
export function providerModelPriceLabel(price: ModelPrice): string {
  if (price.per) {
    const many = (price.per === "image" || price.per === "song") && (price.count ?? 1) > 1;
    const parts = many
      ? [`about ${usd(price.usd)}`, `${price.count} ${price.per}s`]
      : [`about ${usd(price.usd)} per ${price.per}`];
    if (price.resolution) parts.push(price.resolution);
    return parts.join(" · ");
  }
  const parts = [`about ${usd(price.usd)}`, `${price.seconds}s`];
  if (price.resolution) parts.push(price.resolution);
  return parts.join(" · ");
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
