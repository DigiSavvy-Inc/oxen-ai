import type { ReactNode } from "react";
import { useCapturedVideoStill } from "../lib/use-video-still";
import { videoImagePoster, videoStillSource } from "../lib/video-still";

type Props = {
  mediaType: string | null | undefined;
  thumbUrl?: string | null;
  lastFrameUrl?: string | null;
  resultUrl?: string | null;
  /** Shown while a video has no image yet. Library tiles pass nothing and keep the play glyph. */
  fallback?: ReactNode;
};

/** The image a small video tile paints. Until a still exists, the fallback (or nothing) shows. */
export function VideoTileStill({
  mediaType,
  thumbUrl,
  lastFrameUrl,
  resultUrl,
  fallback = null,
}: Props) {
  const poster = mediaType === "video" ? videoImagePoster(thumbUrl, lastFrameUrl) : null;
  const captured = useCapturedVideoStill(videoStillSource(mediaType, resultUrl, poster));
  const src = poster || captured;
  if (!src) return fallback;
  return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />;
}
