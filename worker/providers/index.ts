import { oxenProvider } from "./oxen";
import { DEFAULT_PROVIDER, type Provider, type ProviderId } from "./types";
import { videoRouterProvider } from "./videorouter";

export * from "./types";

/**
 * Every provider Studio can send a job to, keyed by id. Adding one: write an adapter that
 * implements `Provider` (see ./oxen.ts), add its id to PROVIDER_IDS in ./types.ts, and list it
 * here. Nothing else in the generate, poll, archive, cancel, or delete paths changes.
 */
export const PROVIDERS: Record<ProviderId, Provider> = {
  oxen: oxenProvider,
  videorouter: videoRouterProvider,
};

export function getProvider(id: ProviderId): Provider {
  return PROVIDERS[id] ?? PROVIDERS[DEFAULT_PROVIDER];
}

export function listProviders(): Provider[] {
  return Object.values(PROVIDERS);
}
