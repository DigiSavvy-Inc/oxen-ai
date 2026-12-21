import { describe, expect, it } from "vitest";
import { deleteChoices } from "../src/lib/media-delete";
import { estimateGenerationWait } from "../src/lib/progress";
import {
  chargeDiffersFromQuote,
  effectiveProvider,
  elsewhereLabel,
  generationNeedsChargeLookup,
  generationProviderText,
  videoChargeLookupShouldRetry,
  providerChoices,
  providerAspectRatios,
  providerModelControls,
  providerModelEntries,
  providerModelPrice,
  providerModelPriceLabel,
  quoteLabel,
  recordCostLabel,
  recordProviderLabel,
  runningOnLabel,
  showProviderNames,
  audioLengthToSend,
  providerRequiresVoice,
  providerTakesLength,
  providerTakesVoice,
  providerVoiceBlock,
  sortModelsByPrice,
  type ProviderSummary,
  type VideoRouterControls,
} from "../src/lib/providers";
import { acceptComposerDefaults, acceptComposerDraft } from "../worker/project-draft";

function summary(id: "oxen" | "videorouter", hasKey: boolean): ProviderSummary {
  return {
    id,
    label: id === "oxen" ? "Oxen" : "VideoRouter",
    hasKey,
    keyUnreadable: false,
    settings: {},
    kinds: id === "oxen" ? ["image", "video", "audio", "chat"] : ["video"],
    canCancel: id === "oxen",
    quotes: id !== "oxen",
    maxCount: 4,
  };
}

const BOTH = [summary("oxen", true), summary("videorouter", true)];
const OXEN_ONLY = [summary("oxen", true), summary("videorouter", false)];

const SEEDANCE: VideoRouterControls = {
  modelId: "atlascloud/seedance-2.0",
  label: "Seedance 2.0",
  resolutions: ["480p", "720p"],
  duration: { min: 4, max: 12, step: 1 },
  aspectRatios: ["16:9", "9:16"],
  generateAudio: true,
  startImage: true,
  endImage: true,
  references: { images: 4, videos: 1, audio: 1, combined: 5 },
  rates: { "480p": 0.1, "720p": 0.2 },
};

const TEXT_ONLY: VideoRouterControls = {
  ...SEEDANCE,
  modelId: "wan-3.0",
  label: "Wan 3.0",
  startImage: false,
  endImage: false,
  references: null,
};

describe("quote on Generate", () => {
  // A quote is an estimate, never a ceiling: a live job quoted $0.013061 (max equal) cost $0.018568.
  it("words the quote as an estimate, with the likely top when fallbacks are on", () => {
    expect(quoteLabel({ estimateUsd: 0.99, maxUsd: 0.99 })).toBe("about $0.99");
    expect(quoteLabel({ estimateUsd: 0.99, maxUsd: 1.55 })).toBe("about $0.99, up to about $1.55");
    expect(quoteLabel({ estimateUsd: 0.013061, maxUsd: 0.013061 })).toBe("about $0.013");
  });

  it("a job record shows the real charge once known, and the quote too when they differ", () => {
    expect(recordCostLabel({ estimate: 0.013061, max: 0.013061, actual: 0.018568 })).toBe(
      "Quoted $0.013 · Charged $0.019",
    );
    expect(recordCostLabel({ estimate: 0.99, max: 1.55, actual: 1.02 })).toBe("Quoted $0.99 · Charged $1.02");
    // Within a cent and 5%: just the charge.
    expect(recordCostLabel({ estimate: 0.99, max: 0.99, actual: 0.994 })).toBe("$0.99 charged");
    expect(recordCostLabel({ estimate: null, actual: 1.02 })).toBe("$1.02 charged");
    expect(recordCostLabel({ estimate: 0.99, max: 1.55 })).toBe("about $0.99, up to about $1.55");
    expect(recordCostLabel({ estimate: 0.99, max: 0.99 })).toBe("about $0.99");
    // An Oxen estimate has no recorded maximum and keeps its plain price.
    expect(recordCostLabel({ estimate: 0.99 })).toBe("$0.99");
    expect(recordCostLabel({ estimate: null })).toBeNull();
  });

  it("asks for a missing Oxen bill and a missing VideoRouter video charge, and leaves a known image charge", () => {
    const settled = { status: "succeeded", actualCostUsd: null as number | null };
    expect(generationNeedsChargeLookup({ ...settled, provider: "oxen", mediaType: "image" })).toBe(true);
    expect(generationNeedsChargeLookup({ ...settled, provider: "videorouter", mediaType: "video" })).toBe(true);
    expect(generationNeedsChargeLookup({ ...settled, provider: "videorouter", mediaType: "image" })).toBe(false);
    expect(generationNeedsChargeLookup({ ...settled, provider: "videorouter", mediaType: "audio" })).toBe(false);
    expect(
      generationNeedsChargeLookup({ status: "succeeded", provider: "videorouter", mediaType: "video", actualCostUsd: 0.42 }),
    ).toBe(false);
    expect(
      generationNeedsChargeLookup({ status: "running", provider: "videorouter", mediaType: "video", actualCostUsd: null }),
    ).toBe(false);
    const fresh = { provider: "videorouter", mediaType: "video", actualCostUsd: null, updatedAt: 1_000 };
    expect(videoChargeLookupShouldRetry(fresh, 1_010)).toBe(true);
    expect(videoChargeLookupShouldRetry(fresh, 1_000 + 120)).toBe(false);
    expect(videoChargeLookupShouldRetry({ ...fresh, mediaType: "image" }, 1_010)).toBe(false);
    expect(videoChargeLookupShouldRetry({ ...fresh, actualCostUsd: 0.42 }, 1_010)).toBe(false);
    expect(videoChargeLookupShouldRetry({ ...fresh, provider: "oxen" }, 1_010)).toBe(false);
  });

  it("only flags a charge more than a cent, or more than 5%, away from the quote", () => {
    expect(chargeDiffersFromQuote(1, 1.009)).toBe(false);
    expect(chargeDiffersFromQuote(1, 1.02)).toBe(true);
    expect(chargeDiffersFromQuote(0.1, 0.106)).toBe(true);
    expect(chargeDiffersFromQuote(0.1, 0.104)).toBe(false);
  });
});

describe("provider switch", () => {
  it("shows only with more than one key, and only for video modes", () => {
    expect(providerChoices(BOTH, "text-to-video").map((entry) => entry.id)).toEqual(["oxen", "videorouter"]);
    expect(providerChoices(BOTH, "text-to-image")).toEqual([]);
    expect(providerChoices(BOTH, null)).toEqual([]);
    expect(providerChoices(OXEN_ONLY, "text-to-video")).toEqual([]);
    expect(showProviderNames(BOTH)).toBe(true);
    expect(showProviderNames(OXEN_ONLY)).toBe(false);
  });

  it("falls back to Oxen when the chosen provider no longer applies", () => {
    expect(effectiveProvider("videorouter", BOTH, "text-to-video")).toBe("videorouter");
    expect(effectiveProvider("videorouter", BOTH, "text-to-image")).toBe("oxen");
    expect(effectiveProvider("videorouter", OXEN_ONLY, "text-to-video")).toBe("oxen");
  });
});

describe("VideoRouter models in the composer", () => {
  it("lists models that can do the mode", () => {
    const models = [SEEDANCE, TEXT_ONLY];
    expect(providerModelEntries(models, "text-to-video").map((model) => model.id)).toEqual([
      "atlascloud/seedance-2.0",
      "wan-3.0",
    ]);
    expect(providerModelEntries(models, "reference-to-video").map((model) => model.id)).toEqual([
      "atlascloud/seedance-2.0",
    ]);
    expect(providerModelEntries(models, "video-to-video").map((model) => model.id)).toEqual([
      "atlascloud/seedance-2.0",
    ]);
    expect(providerModelEntries(models, "text-to-image")).toEqual([]);
  });

  it("maps capabilities onto the existing controls, with no seed, moderation, or schema price", () => {
    const controls = providerModelControls(SEEDANCE);
    expect(controls).toMatchObject({
      modelId: "atlascloud/seedance-2.0",
      aspectRatios: ["16:9", "9:16"],
      duration: { kind: "int", min: 4, max: 12, step: 1 },
      resolution: ["480p", "720p"],
      generateAudio: true,
      seed: false,
      moderation: null,
      safetyChecker: null,
      pricing: null,
      // References are cited by number, and only a cited file is sent.
      mentions: true,
      mentionKinds: ["image", "video", "audio"],
      frames: { references: true, firstFace: false, lastFace: false },
    });
    expect(controls.slots.map((slot) => [slot.kind, slot.maxItems])).toEqual([
      ["image", 4],
      ["video", 1],
      ["audio", 1],
    ]);
    expect(providerModelControls(TEXT_ONLY)).toMatchObject({ slots: [], frames: null, mentions: false });
  });

  it("uses the catalog aspect list, and the reference list when that mode has one", () => {
    const withAuto = {
      ...TEXT_ONLY,
      aspectRatios: ["16:9", "9:16", "1:1"],
      referenceAspectRatios: ["auto", "16:9"],
    };
    expect(providerAspectRatios(withAuto, "text-to-video")).toEqual(["16:9", "9:16", "1:1"]);
    expect(providerAspectRatios(withAuto, "reference-to-video")).toEqual(["auto", "16:9"]);
    expect(providerAspectRatios(withAuto, "video-to-video")).toEqual(["auto", "16:9"]);
    expect(providerModelControls(withAuto, "video-to-video").aspectRatios).toEqual(["auto", "16:9"]);
    // No reference list: edit and reference keep the ratios the row does list.
    expect(providerAspectRatios({ ...withAuto, referenceAspectRatios: null }, "video-to-video")).toEqual([
      "16:9",
      "9:16",
      "1:1",
    ]);
    expect(providerAspectRatios({ ...TEXT_ONLY, aspectRatios: null }, "text-to-video")).toBeNull();
  });
});

describe("provider labels on records", () => {
  it("always names a job that did not run on Oxen, and Oxen only with more than one key", () => {
    expect(recordProviderLabel("videorouter", "atlascloud", false)).toBe("VideoRouter · atlascloud");
    expect(recordProviderLabel("videorouter", null, false)).toBe("VideoRouter");
    expect(recordProviderLabel("oxen", null, false)).toBeNull();
    expect(recordProviderLabel(undefined, null, false)).toBeNull();
    expect(recordProviderLabel("oxen", null, true)).toBe("Oxen");
    expect(runningOnLabel("videorouter", false)).toBe("Running on VideoRouter");
    expect(runningOnLabel("oxen", false)).toBeNull();
    expect(
      generationProviderText({ provider: "videorouter", providerHost: "fal", actualCostUsd: 1.02 }, false),
    ).toBe("VideoRouter · fal · $1.02 charged");
  });

  it("says where a running job runs", () => {
    const base = { mediaType: "video", createdAt: 1_000, nowMs: 1_010_000 };
    expect(estimateGenerationWait({ ...base, status: "running", providerLabel: "VideoRouter" }).headline).toBe(
      "Running on VideoRouter…",
    );
    expect(estimateGenerationWait({ ...base, status: "queued", providerLabel: "VideoRouter" }).headline).toBe(
      "Queued on VideoRouter…",
    );
    expect(estimateGenerationWait({ ...base, status: "queued" }).headline).toBe("Queued on Oxen…");
  });
});

describe("Delete menu for a VideoRouter item", () => {
  it("does not mention Oxen and offers Remove from Studio only", () => {
    const choices = deleteChoices(1, elsewhereLabel([{ provider: "videorouter" }]));
    expect(choices.map((choice) => choice.scope)).toEqual(["studio"]);
    expect(JSON.stringify(choices)).not.toContain("Oxen");
    expect(choices[0]?.detail).toContain("VideoRouter");
  });

  it("keeps both choices when any item is Oxen's", () => {
    expect(elsewhereLabel([{ provider: "videorouter" }, { provider: "oxen" }])).toBeNull();
    expect(elsewhereLabel([{}])).toBeNull();
    expect(deleteChoices(2, null)).toHaveLength(2);
  });
});

describe("the provider is kept with composer drafts", () => {
  it("round-trips a non-Oxen provider and drops Oxen or anything unknown", () => {
    expect(acceptComposerDraft({ prompt: "p", mode: "text-to-video", model: "wan-3.0", provider: "videorouter" }))
      .toMatchObject({ provider: "videorouter", model: "wan-3.0" });
    expect(acceptComposerDraft({ prompt: "p", mode: "text-to-video", model: "m", provider: "oxen" })).not.toHaveProperty(
      "provider",
    );
    expect(acceptComposerDefaults({ mode: "text-to-video", model: "m", provider: "nope" })).not.toHaveProperty(
      "provider",
    );
  });
});

// The model menu shows what each model would cost for the settings in the composer, so the
// figure has to be for a job that model can actually run, and the cheapest has to come first.
describe("model menu prices", () => {
  const card = (rates: Record<string, number>, duration: { min: number; max: number; step: number } | null) => ({
    rates,
    duration,
  });

  it("prices the chosen duration and resolution, with the platform fee and the count", () => {
    const price = providerModelPrice(card({ "480p": 0.1, "720p": 0.2 }, { min: 4, max: 15, step: 1 }), {
      duration: "10",
      resolution: "720p",
      count: 2,
    });
    expect(price).toEqual({ usd: 4.1, seconds: 10, resolution: "720p" });
    expect(providerModelPriceLabel(price!)).toBe("about $4.10 · 10s · 720p");
  });

  it("brings the duration inside the model's range and says which seconds it priced", () => {
    const price = providerModelPrice(card({ "480p": 0.1 }, { min: 4, max: 15, step: 1 }), {
      duration: 30,
      resolution: "480p",
      count: 1,
    });
    expect(price?.seconds).toBe(15);
    expect(providerModelPriceLabel(price!)).toContain("15s");
  });

  it("falls back to the model's cheapest resolution when it lacks the chosen one", () => {
    const price = providerModelPrice(card({ "1080p": 0.5, "720p": 0.2 }, null), {
      duration: 5,
      resolution: "480p",
      count: 1,
    });
    expect(price).toEqual({ usd: 1.025, seconds: 5, resolution: "720p" });
  });

  it("uses a flat rate without naming a resolution, and has no price without a rate", () => {
    const flat = providerModelPrice(card({ "*": 0.04 }, null), { duration: 5, resolution: "480p", count: 1 });
    expect(flat).toEqual({ usd: 0.205, seconds: 5, resolution: null });
    expect(providerModelPriceLabel(flat!)).toBe("about $0.20 · 5s");
    expect(providerModelPrice(card({}, null), { duration: 5, resolution: "", count: 1 })).toBeNull();
  });

  it("orders cheapest first and puts models with no price last", () => {
    const prices = new Map([
      ["dear", { usd: 3, seconds: 5, resolution: null }],
      ["cheap", { usd: 0.5, seconds: 5, resolution: null }],
      ["unknown", null],
      ["mid", { usd: 1, seconds: 5, resolution: null }],
    ]);
    const sorted = sortModelsByPrice([{ id: "dear" }, { id: "unknown" }, { id: "mid" }, { id: "cheap" }], prices);
    expect(sorted.map((entry) => entry.id)).toEqual(["cheap", "mid", "dear", "unknown"]);
  });
});

// VideoRouter images and audio (#94).
const MEDIA_ROUTER: ProviderSummary = { ...summary("videorouter", true), kinds: ["image", "video", "audio"] };
const BOTH_MEDIA = [summary("oxen", true), MEDIA_ROUTER];

const IMAGE_MODEL: VideoRouterControls = {
  ...TEXT_ONLY,
  modelId: "img",
  label: "Image",
  kind: "image",
  unit: "image",
  resolutions: ["1K", "2K"],
  duration: null,
  aspectRatios: null,
  generateAudio: false,
  // Image rate keys are resolution/quality, not plain resolutions (#94).
  rates: { "1K/standard": 0.04, "2K/standard": 0.08 },
};
const SPEECH_MODEL: VideoRouterControls = {
  ...IMAGE_MODEL,
  modelId: "tts",
  label: "Speech",
  kind: "speech",
  unit: "1m_characters",
  resolutions: null,
  rates: { "*": 30 },
};
const SONG_MODEL: VideoRouterControls = { ...SPEECH_MODEL, modelId: "song", kind: "music", unit: "song", rates: { "*": 0.5 } };
const SFX_MODEL: VideoRouterControls = { ...SPEECH_MODEL, modelId: "boom", kind: "sfx", unit: "second", rates: { "*": 0.02 } };

describe("provider switch for images and audio", () => {
  it("shows in image and audio modes when the provider runs them, never in chat", () => {
    expect(providerChoices(BOTH_MEDIA, "text-to-image").map((entry) => entry.id)).toEqual(["oxen", "videorouter"]);
    expect(providerChoices(BOTH_MEDIA, "image-to-image")).toHaveLength(2);
    expect(providerChoices(BOTH_MEDIA, "text-to-audio")).toHaveLength(2);
    expect(providerChoices(BOTH_MEDIA, "chat")).toEqual([]);
    expect(effectiveProvider("videorouter", BOTH_MEDIA, "text-to-audio")).toBe("videorouter");
    expect(effectiveProvider("videorouter", BOTH_MEDIA, "chat")).toBe("oxen");
  });

  it("lists each model only in the modes it makes", () => {
    const models = [SEEDANCE, IMAGE_MODEL, SPEECH_MODEL, SONG_MODEL];
    expect(providerModelEntries(models, "text-to-image").map((model) => model.id)).toEqual(["img"]);
    expect(providerModelEntries(models, "image-to-image").map((model) => model.id)).toEqual(["img"]);
    expect(providerModelEntries(models, "text-to-audio").map((model) => model.id)).toEqual(["tts", "song"]);
    expect(providerModelEntries(models, "text-to-video").map((model) => model.id)).toEqual(["atlascloud/seedance-2.0"]);
    expect(providerModelEntries([SPEECH_MODEL], "text-to-audio")[0]?.capabilities?.output).toEqual(["audio"]);
  });

  it("gives an image model a required, cited image only in Image → Image", () => {
    expect(providerModelControls(IMAGE_MODEL, "text-to-image")).toMatchObject({
      slots: [],
      mentions: false,
      resolution: ["1K", "2K"],
      aspectRatios: null,
    });
    const withAspect = providerModelControls(
      { ...IMAGE_MODEL, modelId: "img-edit", aspectRatios: ["auto", "1:1", "16:9"] },
      "image-to-image",
    );
    expect(withAspect.aspectRatios).toEqual(["auto", "1:1", "16:9"]);
    expect(withAspect.slots).toHaveLength(1);
    const i2i = providerModelControls(IMAGE_MODEL, "image-to-image");
    expect(i2i.slots).toEqual([
      // The model list states no limit, so Studio's own per-job cap applies.
      { field: "input_images", kind: "image", required: true, maxItems: 16, asArray: true },
    ]);
    // Only the images the prompt cites are sent, the same as video references.
    expect(i2i.mentions).toBe(true);
    expect(providerModelControls(SPEECH_MODEL, "text-to-audio")).toMatchObject({
      slots: [],
      resolution: null,
      duration: null,
      seed: false,
    });
  });

  it("offers a voice on every speech model and blocks Generate only where there is no default", () => {
    expect(providerTakesVoice(SPEECH_MODEL)).toBe(true);
    expect(providerTakesVoice(SONG_MODEL)).toBe(false);
    // Kokoro and OpenAI speak without a voice; MiniMax and ElevenLabs need one.
    const kokoro = { ...SPEECH_MODEL, modelId: "hexgrad/Kokoro-82M", label: "Kokoro" };
    const minimax = { ...SPEECH_MODEL, modelId: "minimax/speech-02-hd", label: "Speech 02 HD" };
    const eleven = { ...SPEECH_MODEL, modelId: "eleven_multilingual_v2", label: "ElevenLabs Multilingual" };
    expect(providerRequiresVoice(kokoro)).toBe(false);
    expect(providerVoiceBlock(kokoro, "")).toBeNull();
    expect(providerRequiresVoice(minimax)).toBe(true);
    expect(providerRequiresVoice(eleven)).toBe(true);
    expect(providerVoiceBlock(minimax, "  ")).toContain("needs a voice");
    expect(providerVoiceBlock(minimax, "English_Graceful_Lady")).toBeNull();
    expect(providerVoiceBlock({ ...SONG_MODEL, modelId: "minimax/music" }, "")).toBeNull();
  });

  it("offers a length on music and sound effects, sent only when it is a positive number", () => {
    expect(providerTakesLength(SONG_MODEL)).toBe(true);
    expect(providerTakesLength(SFX_MODEL)).toBe(true);
    expect(providerTakesLength(SPEECH_MODEL)).toBe(false);
    expect(providerTakesLength(IMAGE_MODEL)).toBe(false);
    expect(audioLengthToSend("2")).toBe(2);
    expect(audioLengthToSend(" 7.5 ")).toBe(7.5);
    expect(audioLengthToSend("")).toBeUndefined();
    expect(audioLengthToSend("0")).toBeUndefined();
    expect(audioLengthToSend("soon")).toBeUndefined();
  });

  it("says a price is known only after the job instead of showing a number", () => {
    expect(quoteLabel({ estimateUsd: null, maxUsd: null })).toBe("price known after the job");
  });
});

describe("model menu prices for images and audio", () => {
  const opts = { duration: 5, resolution: "2K", count: 2 };

  it("prices images and songs per output times the count, with the fee", () => {
    const image = providerModelPrice(IMAGE_MODEL, opts);
    expect(image).toEqual({ usd: 0.164, seconds: null, resolution: "2K", per: "image", count: 2 });
    expect(providerModelPriceLabel(image!)).toBe("about $0.16 · 2 images · 2K");
    const song = providerModelPrice(SONG_MODEL, { ...opts, count: 1 });
    expect(providerModelPriceLabel(song!)).toBe("about $0.51 per song");
  });

  it("prices sound by the second and speech by 1,000 characters, where the length is not known", () => {
    expect(providerModelPriceLabel(providerModelPrice(SFX_MODEL, opts)!)).toBe("about $0.021 per second");
    const speech = providerModelPrice(SPEECH_MODEL, opts);
    // $30 per million characters, plus the 2.5% fee, is about 3 cents per 1,000.
    expect(speech?.usd).toBeCloseTo(0.03075, 3);
    expect(providerModelPriceLabel(speech!)).toBe("about $0.031 per 1,000 characters");
  });

  it("prices a pixel-size option at the rate keys it stands for", () => {
    const sized = { ...IMAGE_MODEL, rates: { "1024x1024/high": 0.2, "1024x1024/low": 0.02, "*": 0.05 } };
    expect(providerModelPrice(sized, { ...opts, resolution: "1024x1024/low", count: 1 })).toMatchObject({
      usd: 0.0205,
      resolution: "1024x1024/low",
    });
    // A size the card does not price falls back to the flat rate.
    expect(providerModelPrice(sized, { ...opts, resolution: "2K", count: 1 })).toMatchObject({ resolution: null });
  });

  it("puts a free model first: $0 is a price", () => {
    const free = { ...IMAGE_MODEL, modelId: "free", rates: { "*": 0 } };
    expect(providerModelPrice(free, opts)).toMatchObject({ usd: 0 });
    const models = [IMAGE_MODEL, free];
    const prices = new Map(models.map((model) => [model.modelId, providerModelPrice(model, opts)]));
    expect(sortModelsByPrice(models.map((model) => ({ id: model.modelId })), prices).map((m) => m.id)).toEqual([
      "free",
      "img",
    ]);
  });

  it("has no price for a unit it does not know, and sorts those last", () => {
    const odd = { ...SONG_MODEL, modelId: "odd", unit: "token" };
    expect(providerModelPrice(odd, opts)).toBeNull();
    // Token- and byte-billed speech and megapixel images have no figure before the job.
    for (const unit of ["1m_tokens", "1m_bytes", "megapixel", "megapixel_block"]) {
      expect(providerModelPrice({ ...SONG_MODEL, unit }, opts)).toBeNull();
    }
    const models = [odd, SONG_MODEL, SFX_MODEL];
    const prices = new Map(models.map((model) => [model.modelId, providerModelPrice(model, opts)]));
    const sorted = sortModelsByPrice(
      models.map((model) => ({ id: model.modelId })),
      prices,
    );
    expect(sorted.map((entry) => entry.id)).toEqual(["boom", "song", "odd"]);
  });
});

// Image and speech jobs cost fractions of a cent; a rounded "$0.000" would read as free.
describe("prices under a cent", () => {
  it("keeps two meaningful figures", () => {
    expect(quoteLabel({ estimateUsd: 0.000207, maxUsd: 0.000207 })).toBe("about $0.00021");
    expect(quoteLabel({ estimateUsd: 0.000028, maxUsd: 0.000028 })).toBe("about $0.000028");
    expect(quoteLabel({ estimateUsd: 0.0037, maxUsd: 0.0037 })).toBe("about $0.0037");
    expect(quoteLabel({ estimateUsd: 0.013061, maxUsd: 0.013061 })).toBe("about $0.013");
  });
});
