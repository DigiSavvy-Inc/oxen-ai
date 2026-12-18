export type PlayableMedia = "video" | "audio";

/** Video and audio are the only results that can start on their own. */
export function playableMedia(mediaType: string | null | undefined): PlayableMedia | null {
  if (mediaType === "video" || mediaType === "audio") return mediaType;
  return null;
}

/**
 * The run to start when a job finishes.
 * Only video or audio this tab started, and only when that run is the one on screen
 * (or the canvas was empty and this finish is about to be shown).
 * Selecting the same run later does not call this.
 */
export function autoPlayIdOnFinish(input: {
  id: string;
  mediaType: string | null | undefined;
  startedHere: boolean;
  wasActive: boolean;
  status: string;
  /** The run on screen. Null when the canvas is empty. */
  selectedId: string | null;
}): string | null {
  if (!input.startedHere || !input.wasActive) return null;
  if (input.status !== "succeeded") return null;
  if (!playableMedia(input.mediaType)) return null;
  if (input.selectedId != null && input.selectedId !== input.id) return null;
  return input.id;
}

/** True only while the on-screen run is the one that just finished in this view. */
export function showingAutoPlay(selectedId: string | null | undefined, autoPlayId: string | null): boolean {
  return Boolean(selectedId && autoPlayId && selectedId === autoPlayId);
}
