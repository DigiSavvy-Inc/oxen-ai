import { describe, expect, it } from "vitest";
import { deleteChoices } from "../src/lib/media-delete";
import { estimateGenerationWait } from "../src/lib/progress";
import {
  chargeDiffersFromQuote,
  effectiveProvider,
  elsewhereLabel,
  generationProviderText,
  providerChoices,
  providerModelControls,
  providerModelEntries,
  providerModelPrice,
  providerModelPriceLabel,
  quoteLabel,
  recordCostLabel,
  recordProviderLabel,
  runningOnLabel,
  showProviderNames,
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
