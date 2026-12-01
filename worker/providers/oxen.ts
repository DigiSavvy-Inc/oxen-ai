import { fetchOxenCredits } from "../credits";
import {
  cancelGeneration,
  downloadOxenResult,
  enqueueGeneration,
  extractOxenErrorMessage,
  extractOxenTiming,
  extractResultUrl,
  getGeneration,
  listModels,
} from "../oxen";
import { PROVIDER_LABELS, type Provider, type ProviderPoll } from "./types";

/** Oxen's queue response as a provider poll. Status words pass through unchanged. */
export function oxenPollFromRemote(remote: Record<string, unknown>): ProviderPoll {
  const timing = extractOxenTiming(remote);
  return {
    status: String(remote.status ?? ""),
    resultUrl: extractResultUrl(remote),
    // Oxen does not report a per-job charge; spend uses the composer's estimate.
    costUsd: null,
    error: extractOxenErrorMessage(remote),
    enqueuedAt: timing.enqueuedAt,
    startedAt: timing.startedAt,
    etaSeconds: timing.etaSeconds,
    progress: timing.progress,
    raw: remote,
  };
}

/**
 * Oxen through the provider interface. A thin wrapper over worker/oxen.ts: the Oxen request body
 * is still built by `buildEnqueuePayload` in the generate route, and one queue call makes every
 * output (`num_generations`).
 */
export const oxenProvider: Provider = {
  id: "oxen",
  label: PROVIDER_LABELS.oxen,
  kinds: ["image", "video", "audio", "chat"],
  canCancel: true,
  quotes: false,
  maxCount: 4,
  listModels: (key) => listModels(key),
  // The composer prices Oxen models from their schema pricing; there is no quote endpoint.
  quote: async () => null,
  enqueue: async (key, job) => {
    const generations = await enqueueGeneration(key, job as Record<string, unknown>);
    return generations.map((gen) => ({ jobId: gen.generation_id, status: gen.status || "queued" }));
  },
  poll: async (key, jobId) => oxenPollFromRemote(await getGeneration(key, jobId)),
  cancel: (key, jobId) => cancelGeneration(key, jobId),
  balance: (key) => fetchOxenCredits(key),
  download: (key, url) => downloadOxenResult(key, url),
};
