import { fetchOxenCredits } from "../credits";
import {
  cancelGeneration,
  downloadOxenResult,
  enqueueGeneration,
  extractOxenCost,
  extractOxenErrorMessage,
  extractOxenTiming,
  extractResultUrl,
  getGeneration,
  getGenerationDetails,
  listModels,
  oxenStatusIsTerminal,
} from "../oxen";
import { PROVIDER_LABELS, type Provider, type ProviderPoll } from "./types";

/** Oxen's queue response as a provider poll. Status words pass through unchanged. */
export function oxenPollFromRemote(remote: Record<string, unknown>): ProviderPoll {
  const timing = extractOxenTiming(remote);
  return {
    status: String(remote.status ?? ""),
    resultUrl: extractResultUrl(remote),
    costUsd: extractOxenCost(remote),
    error: extractOxenErrorMessage(remote),
    enqueuedAt: timing.enqueuedAt,
    startedAt: timing.startedAt,
    etaSeconds: timing.etaSeconds,
    progress: timing.progress,
    raw: remote,
  };
}

/**
 * The billed amount Oxen recorded for this job. Queue status has no cost; the details
 * endpoint does, once Oxen has charged the row. A missing or failed read stays unknown.
 */
export async function oxenChargedUsd(
  apiKey: string,
  jobId: string,
  remote?: Record<string, unknown> | null,
): Promise<number | null> {
  const known = extractOxenCost(remote);
  if (known != null) return known;
  try {
    return extractOxenCost(await getGenerationDetails(apiKey, jobId));
  } catch {
    return null;
  }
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
  poll: async (key, jobId) => {
    const remote = await getGeneration(key, jobId);
    const poll = oxenPollFromRemote(remote);
    if (poll.costUsd == null && oxenStatusIsTerminal(poll.status)) {
      poll.costUsd = await oxenChargedUsd(key, jobId, remote);
    }
    return poll;
  },
  cancel: (key, jobId) => cancelGeneration(key, jobId),
  balance: (key) => fetchOxenCredits(key),
  download: (key, url) => downloadOxenResult(key, url),
};
