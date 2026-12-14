import { modeIsVideo, type GenerationMode } from "./api";
import type { MediaKind } from "./files";

export {
  preferredAspectRatio,
  resolveEnqueueAspectRatio,
  showGetLastFrame,
} from "../../worker/schema";

export function aspectCatalog(
  controls: { aspectRatios?: string[] | null } | null | undefined,
  mode: GenerationMode | null,
): string[] {
  if (controls?.aspectRatios && controls.aspectRatios.length > 0) {
    return controls.aspectRatios;
  }
  if (mode === "text-to-audio") return [];
  if (mode && modeIsVideo(mode)) return ["16:9", "9:16", "1:1"];
  return ["1:1", "16:9", "9:16", "4:3", "3:4"];
}

export function aspectSelectOptions(catalog: string[], current: string): string[] {
  if (!current || catalog.includes(current)) return catalog;
  return [current, ...catalog];
}

/** Menu label for a catalog ratio. `auto` is the value the host accepts; the control reads Auto. */
export function aspectOptionLabel(ratio: string): string {
  return ratio === "auto" ? "Auto" : ratio;
}

/**
 * Ratios the Aspect control lists. VideoRouter lists only what that model's catalog offers.
 * Oxen keeps its fallback list when a schema names none.
 */
export function composerAspectRatios(
  controls: { aspectRatios?: string[] | null } | null | undefined,
  mode: GenerationMode | null,
  provider: string,
): string[] {
  if (provider !== "oxen") return controls?.aspectRatios?.length ? controls.aspectRatios : [];
  return aspectCatalog(controls, mode);
}

export function takeStagedOfKind<T extends { kind: MediaKind }>(
  items: T[],
  kind: MediaKind,
  cap: number,
): T[] {
  if (cap <= 0) return [];
  return items.filter((item) => item.kind === kind).slice(0, cap);
}
