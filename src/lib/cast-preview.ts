import type { CastItem } from "./cast";

/** Drag payload for one project reference card. Distinct from gallery attach and chip reorder. */
export const CAST_ENTRY_DRAG_TYPE = "application/x-oxen-cast-entry";

const PREVIEW_GAP = 8;
const PREVIEW_MARGIN = 8;

export type CastHoverKind = CastItem["kind"];

export type CastHoverPreview = {
  id: string;
  kind: CastHoverKind;
  name: string;
  token: string;
  src: string;
};

type MediaQuery = (query: string) => Pick<MediaQueryList, "matches">;

/** Hover previews are for a mouse. A phone keeps tap, arrows, and the existing controls. */
export function hoverPreviewEnabled(
  media: MediaQuery | null = typeof window === "undefined" ? null : (query) => window.matchMedia(query),
): boolean {
  if (!media) return false;
  if (media("(max-width: 860px)").matches) return false;
  if (media("(pointer: coarse)").matches) return false;
  return true;
}

/** The file a hover preview inspects. Images use the full file; audio and video use the playable URL. */
export function castHoverSrc(item: Pick<CastItem, "kind" | "url" | "preview">): string {
  switch (item.kind) {
    case "image":
      return item.url || item.preview;
    case "video":
    case "audio":
      return item.url || item.preview;
    default: {
      const _never: never = item.kind;
      return _never;
    }
  }
}

/**
 * Put the hover preview beside the card, left first, so it does not cover the arrows,
 * the toggle, or remove. Clamp to the viewport.
 */
export function placeCastPreview(
  card: { left: number; top: number; right: number; bottom: number },
  preview: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const margin = PREVIEW_MARGIN;
  const gap = PREVIEW_GAP;
  const width = Math.max(0, preview.width);
  const height = Math.max(0, preview.height);
  const leftRoom = card.left - gap - margin;
  const rightRoom = viewport.width - margin - (card.right + gap);
  let left = leftRoom >= width || leftRoom >= rightRoom ? card.left - gap - width : card.right + gap;
  const maxLeft = Math.max(margin, viewport.width - margin - width);
  if (left > maxLeft) left = maxLeft;
  if (left < margin) left = margin;
  let top = card.top;
  const maxTop = Math.max(margin, viewport.height - margin - height);
  if (top > maxTop) top = maxTop;
  if (top < margin) top = margin;
  return { left: Math.round(left), top: Math.round(top) };
}
