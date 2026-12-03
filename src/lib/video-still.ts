import { videoStillTime } from "../../worker/video-thumb";
import { galleryPreviewIsImage } from "./gallery-thumbs";

const MAX_EDGE = 320;
const CONCURRENT = 2;

let active = 0;
const waiting: Array<() => void> = [];
const frames = new Map<string, string>();

function acquire(): Promise<void> {
  if (active < CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(() => {
      active += 1;
      resolve();
    });
  });
}

function release(): void {
  active -= 1;
  const next = waiting.shift();
  if (next) next();
}

export function videoStillKey(src: string, seconds: number): string {
  return `${seconds}\n${src}`;
}

/** A JPEG already grabbed for this file and capture time. */
export function cachedVideoStill(src: string, seconds: number): string | null {
  if (!src) return null;
  return frames.get(videoStillKey(src, seconds)) ?? null;
}

/**
 * An image we can paint in a small video tile.
 * A stored thumbnail wins. The last frame is the fallback image. A video file is neither.
 */
export function videoImagePoster(
  thumbUrl?: string | null,
  lastFrameUrl?: string | null,
): string | null {
  if (thumbUrl && galleryPreviewIsImage(thumbUrl)) return thumbUrl;
  if (lastFrameUrl && galleryPreviewIsImage(lastFrameUrl)) return lastFrameUrl;
  return null;
}

/** The clip to grab a still from when the tile has no image yet. */
export function videoStillSource(
  mediaType: string | null | undefined,
  resultUrl: string | null | undefined,
  poster: string | null,
): string | null {
  if (poster || mediaType !== "video") return null;
  const src = resultUrl?.trim() ?? "";
  return src || null;
}

function paint(video: HTMLVideoElement): string | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  try {
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return null;
  }
}

function drawFrame(src: string, seconds: number, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    if (!src.startsWith("blob:") && !src.startsWith("data:")) video.crossOrigin = "anonymous";
    video.style.cssText = "position:fixed;width:8px;height:8px;left:-9999px;opacity:0;pointer-events:none";
    let settled = false;
    const finish = (url: string | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      video.removeAttribute("src");
      video.load();
      video.remove();
      resolve(url);
    };
    const onAbort = () => finish(null);
    signal.addEventListener("abort", onAbort);
    const grab = () => finish(paint(video));
    video.addEventListener("error", () => finish(null), { once: true });
    video.addEventListener(
      "loadedmetadata",
      () => {
        const target = videoStillTime(seconds, video.duration);
        if (target <= 0.01) {
          if (video.readyState >= 2) grab();
          else video.addEventListener("loadeddata", grab, { once: true });
          return;
        }
        video.addEventListener("seeked", grab, { once: true });
        try {
          video.currentTime = target;
        } catch {
          finish(null);
        }
      },
      { once: true },
    );
    document.body.appendChild(video);
    video.src = src;
  });
}

/** Longest edge of the soft copy behind an opened video. */
export const WASH_EDGE = 64;

/** A small cover for the blur behind an opened clip. Never larger than `edge`. */
export function washSize(
  width: number,
  height: number,
  edge = WASH_EDGE,
): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: 1, height: 1 };
  const scale = Math.min(1, edge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** A low-resolution JPEG of an image. A tainted canvas, or no document, is null. */
export function downscaleStill(src: string, edge = WASH_EDGE): Promise<string | null> {
  if (!src || typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith("blob:") && !src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => {
      const size = washSize(img.naturalWidth, img.naturalHeight, edge);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(null);
        return;
      }
      context.drawImage(img, 0, 0, size.width, size.height);
      try {
        resolve(canvas.toDataURL("image/jpeg", 0.62));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** One JPEG still from a video. Repeated calls for the same source and time reuse the first frame. */
export async function captureVideoStill(
  src: string,
  seconds: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!src || signal.aborted || typeof document === "undefined") return null;
  const key = videoStillKey(src, seconds);
  const cached = frames.get(key);
  if (cached) return cached;
  await acquire();
  try {
    if (signal.aborted) return null;
    const again = frames.get(key);
    if (again) return again;
    const url = await drawFrame(src, seconds, signal);
    if (url) frames.set(key, url);
    return url;
  } finally {
    release();
  }
}
