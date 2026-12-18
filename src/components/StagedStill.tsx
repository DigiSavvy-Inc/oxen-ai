import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { galleryPreviewIsImage } from "../lib/gallery-thumbs";
import { useCapturedVideoStill } from "../lib/use-video-still";

const FULL_EDGE = 2048;

function joinClass(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

function sameMedia(left: string, right: string): boolean {
  if (left === right) return true;
  if (!left || !right || typeof window === "undefined") return false;
  try {
    return new URL(left, window.location.href).href === new URL(right, window.location.href).href;
  } catch {
    return false;
  }
}

/** Aspect ratio of a thumbnail already decoded on the page, so the stand-in can match the full frame. */
function cachedRatio(url: string): number | null {
  if (typeof document === "undefined") return null;
  for (const img of Array.from(document.images)) {
    if (!img.naturalWidth) continue;
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!sameMedia(src, url)) continue;
    return img.naturalWidth / img.naturalHeight;
  }
  return null;
}

function frameSize(ratio: number): { width: number; height: number } {
  if (ratio >= 1) {
    return { width: FULL_EDGE, height: Math.max(1, Math.round(FULL_EDGE / ratio)) };
  }
  return { width: Math.max(1, Math.round(FULL_EDGE * ratio)), height: FULL_EDGE };
}

function cachedComplete(url: string): boolean {
  if (typeof document === "undefined" || !url) return false;
  for (const img of Array.from(document.images)) {
    if (!img.complete || !img.naturalWidth) continue;
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (sameMedia(src, url)) return true;
  }
  return false;
}

function frameProps(scale: boolean, ratio: number | null): { className: string; style?: CSSProperties } {
  if (!scale || !ratio) return { className: "staged-still" };
  return {
    className: "staged-still is-scaled",
    style: { "--still-ratio": String(ratio) } as CSSProperties,
  };
}

/** First frame of a video element that is already showing this file. */
function visibleVideoFrame(src: string): { url: string; ratio: number } | null {
  if (typeof document === "undefined") return null;
  const matches = Array.from(document.querySelectorAll("video")).filter((video) => {
    if (video.readyState < 2 || !video.videoWidth) return false;
    const current = video.currentSrc || video.getAttribute("src") || "";
    return sameMedia(current, src);
  });
  const video = matches.find((item) => item.offsetWidth > 0 && item.offsetHeight > 0) ?? matches[0];
  if (!video) return null;
  try {
    const canvas = document.createElement("canvas");
    const width = Math.min(video.videoWidth, 480);
    const height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(video, 0, 0, width, height);
    return { url: canvas.toDataURL("image/jpeg", 0.72), ratio: video.videoWidth / video.videoHeight };
  } catch {
    return null;
  }
}

type StillProps = {
  thumb?: string | null;
  full: string;
  alt: string;
  className?: string;
  /** Give the cached thumb the layout size of a large file so the frame does not jump when the file arrives. */
  scale?: boolean;
  title?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
};

/**
 * Show a thumbnail that is already on screen, then cover it with the full file once that file has decoded.
 * Keeps the previous full file from sitting in place while the next download finishes.
 */
export function StagedStill({ thumb, full, alt, className, scale = false, title, onClick }: StillProps) {
  const staged = Boolean(thumb && thumb !== full);
  const [forFull, setForFull] = useState(full);
  const [ready, setReady] = useState(() => cachedComplete(full));
  const [ratio, setRatio] = useState<number | null>(() => (scale && thumb ? cachedRatio(thumb) : null));
  if (forFull !== full) {
    setForFull(full);
    setReady(cachedComplete(full));
    setRatio(scale && thumb ? cachedRatio(thumb) : null);
  }

  if (!staged || !thumb) {
    return <img className={className} src={full} alt={alt} title={title} draggable={false} onClick={onClick} />;
  }

  const size = scale && ratio ? frameSize(ratio) : null;
  const reveal = (img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setReady(true);
  };

  const frame = frameProps(scale, ratio);
  return (
    <span className={frame.className} style={frame.style} onClick={onClick}>
      <img
        className={joinClass(className, "staged-base")}
        src={thumb}
        alt={alt}
        title={title}
        decoding="sync"
        draggable={false}
        width={size?.width}
        height={size?.height}
        onLoad={(event) => {
          const img = event.currentTarget;
          if (img.naturalWidth > 0) setRatio(img.naturalWidth / img.naturalHeight);
        }}
      />
      <img
        className={joinClass(className, "staged-sharp", ready && "is-ready")}
        src={full}
        alt=""
        aria-hidden
        draggable={false}
        decoding="async"
        ref={reveal}
        onLoad={(event) => reveal(event.currentTarget)}
      />
    </span>
  );
}

type VideoProps = {
  src: string;
  poster?: string | null;
  className?: string;
  controls?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  muted?: boolean;
  playsInline?: boolean;
  preload?: "none" | "metadata" | "auto";
  label?: string;
  scale?: boolean;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
};

/** A video file is not a poster. Using it as the stand-in image collapses the player. */
function imagePoster(poster: string | null | undefined): string | null {
  if (!poster || !galleryPreviewIsImage(poster)) return null;
  return poster;
}

/** Show the frame already visible in the strip, then the new video once it has a frame of its own. */
export function StagedVideo({
  src,
  poster,
  className,
  controls,
  autoPlay,
  loop,
  muted,
  playsInline,
  preload = "metadata",
  label,
  scale = false,
  onClick,
}: VideoProps) {
  const posterImage = imagePoster(poster);
  const captured = useCapturedVideoStill(posterImage ? null : src);
  const frameUrl = posterImage || captured;
  const videoNode = useRef<HTMLVideoElement | null>(null);
  const [forSrc, setForSrc] = useState(src);
  const [ready, setReady] = useState(false);
  const [still, setStill] = useState<{ url: string; ratio: number | null } | null>(() => {
    const frame = visibleVideoFrame(src);
    if (frame) return frame;
    return posterImage ? { url: posterImage, ratio: cachedRatio(posterImage) } : null;
  });
  const standIn =
    still ?? (frameUrl ? { url: frameUrl, ratio: cachedRatio(frameUrl) } : null);
  if (forSrc !== src) {
    const frame = visibleVideoFrame(src);
    setForSrc(src);
    setReady(false);
    setStill(frame ? frame : frameUrl ? { url: frameUrl, ratio: cachedRatio(frameUrl) } : null);
  }

  const reveal = (video: HTMLVideoElement | null) => {
    videoNode.current = video;
    if (video && video.readyState >= 2) setReady(true);
  };

  useEffect(() => {
    const node = videoNode.current;
    if (!node) return;
    if (autoPlay) {
      void node.play().catch(() => {});
      return;
    }
    if (!node.paused) node.pause();
  }, [autoPlay]);
  useEffect(() => {
    return () => {
      videoNode.current?.pause();
    };
  }, []);
  const video = (
    <video
      className={joinClass(className, standIn && "staged-sharp", standIn && ready && "is-ready")}
      src={src}
      aria-label={label}
      poster={frameUrl ?? undefined}
      controls={controls}
      autoPlay={autoPlay}
      loop={loop}
      muted={muted}
      playsInline={playsInline}
      preload={preload}
      draggable={false}
      ref={reveal}
      onLoadedData={(event) => reveal(event.currentTarget)}
      onClick={onClick}
    />
  );
  if (!standIn) return video;

  const size = scale && standIn.ratio ? frameSize(standIn.ratio) : null;
  const frame = frameProps(scale, standIn.ratio);
  return (
    <span className={frame.className} style={frame.style} onClick={onClick}>
      <img
        className={joinClass(className, "staged-base")}
        src={standIn.url}
        alt=""
        decoding="sync"
        width={size?.width}
        height={size?.height}
        onLoad={(event) => {
          const img = event.currentTarget;
          if (!standIn.ratio && img.naturalWidth > 0) {
            setStill({ url: standIn.url, ratio: img.naturalWidth / img.naturalHeight });
          }
        }}
      />
      {video}
    </span>
  );
}
