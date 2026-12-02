import { providerDisplayLabel, type ProviderId, type ProviderSettings } from "../../worker/providers/types";
import type { VideoRouterControls } from "../../worker/providers/videorouter";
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
  estimateUsd: number;
  maxUsd: number;
  notes: string[];
  count?: number;
};

const VIDEO_MODES: GenerationMode[] = ["text-to-video", "reference-to-video", "video-to-video"];

/** Dollars and cents; a few cents or less keep a third decimal so $0.013 does not read as $0.01. */
function usd(amount: number): string {
  return `$${amount.toFixed(Math.abs(amount) < 0.1 && amount !== 0 ? 3 : 2)}`;
}

/**
 * "about $0.99", or "about $0.99, up to about $1.55" when the job could cost more. A provider's
 * quote is an estimate, not a ceiling: the real charge is recorded after the job (a live
 * VideoRouter job quoted $0.013 was charged $0.019).
 */
export function quoteLabel(quote: Pick<ProviderQuote, "estimateUsd" | "maxUsd">): string {
  const low = usd(quote.estimateUsd);
  const high = usd(quote.maxUsd);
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

/** The provider switch shows for a video mode when more than one provider with that kind has a key. */
export function providerChoices(
  providers: readonly ProviderSummary[],
  mode: GenerationMode | null,
): ProviderSummary[] {
  if (!mode || !VIDEO_MODES.includes(mode) || !showProviderNames(providers)) return [];
  const choices = providersWithKeys(providers).filter((provider) => provider.kinds.includes("video"));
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
    .map((controls) => ({
      id: controls.modelId,
      display_name: controls.label,
      capabilities: {
        input: [
          "text",
          ...(controls.startImage || (controls.references?.images ?? 0) > 0 ? ["image"] : []),
          ...((controls.references?.videos ?? 0) > 0 ? ["video"] : []),
        ],
        output: ["video"],
      },
      pricing: null,
    }));
}

/**
 * The composer's controls for a VideoRouter model, in the shape Oxen models use, so the existing
 * toolbar shows resolution, duration, aspect ratio, audio, frames, and reference slots. Price comes
 * from the quote, not from schema pricing.
 */
export function providerModelControls(controls: VideoRouterControls): ModelControls {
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
    duration: controls.duration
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

/** VideoRouter adds this to every job, on top of the per-second rate. */
export const VIDEOROUTER_FEE_RATE = 0.025;

/** What a model would cost for the current settings, and the settings the figure is for. */
export type ModelPrice = { usd: number; seconds: number; resolution: string | null };

/**
 * A model's price from its own rate card, for the model menu. It uses the duration and resolution
 * set in the composer when the model allows them. A duration outside the model's range is brought
 * inside it, and a resolution the model lacks falls back to its cheapest one, so the figure is
 * always for a job the model can run. The label names the seconds and resolution it used.
 */
export function providerModelPrice(
  controls: Pick<VideoRouterControls, "rates" | "duration">,
  opts: { duration: unknown; resolution: string; count: number },
): ModelPrice | null {
  const rates = Object.entries(controls.rates ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] > 0,
  );
  if (rates.length === 0) return null;
  const asked = rates.find(([key]) => key === opts.resolution);
  const flat = rates.find(([key]) => key === "*");
  const cheapest = rates.filter(([key]) => key !== "*").sort((a, b) => a[1] - b[1])[0];
  const [key, rate] = asked ?? flat ?? cheapest ?? rates[0]!;
  const wanted = typeof opts.duration === "string" ? Number(opts.duration) : opts.duration;
  let seconds = typeof wanted === "number" && Number.isFinite(wanted) && wanted > 0 ? wanted : 5;
  if (controls.duration) seconds = Math.min(Math.max(seconds, controls.duration.min), controls.duration.max);
  const count = Math.max(1, Math.floor(opts.count) || 1);
  const total = rate * seconds * (1 + VIDEOROUTER_FEE_RATE) * count;
  return { usd: Math.round(total * 10_000) / 10_000, seconds, resolution: key === "*" ? null : key };
}

/** "about $2.64 · 30s · 480p". The same "about" as the Generate button: a rate card is not a bill. */
export function providerModelPriceLabel(price: ModelPrice): string {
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
