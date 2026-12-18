import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref } from "react";
import { clipTimeLabel, enlargedClipFit, seekVideo, togglePlayback, togglePlayerFullscreen } from "../lib/enlarged-video";
import { downscaleStill, videoImagePoster, videoStillSource } from "../lib/video-still";
import { useCapturedVideoStill } from "../lib/use-video-still";

export function VideoPlayMark() {
  return (
    <span className="history-play" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path
          fill="currentColor"
          d="M9.5 7.1a1 1 0 0 1 1.52-.85l7.1 4.4a1 1 0 0 1 0 1.7l-7.1 4.4A1 1 0 0 1 9.5 16V7.1z"
        />
      </svg>
    </span>
  );
}

function stopPlayerEvent(event: { stopPropagation: () => void; preventDefault?: () => void }) {
  event.stopPropagation();
}

function WideIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M2.5 8h11M6 4.75 2.75 8 6 11.25M10 4.75 13.25 8 10 11.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FullIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M3.25 6.25V3.25H6.25M9.75 3.25h3v3M12.75 9.75v3h-3M6.25 12.75h-3v-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The opened video. The clip keeps its own shape. A soft, small copy of the
 * same still fills the rest of the frame. The still and the clip ignore hits.
 * A clear layer over them takes a tap for play and pause, and the track, wide
 * frame, and full screen sit above that.
 */
export function EnlargedVideo({
  src,
  thumbUrl,
  lastFrameUrl,
  videoRef,
  autoPlay = false,
}: {
  src: string;
  thumbUrl?: string | null;
  lastFrameUrl?: string | null;
  videoRef?: Ref<HTMLVideoElement>;
  autoPlay?: boolean;
}) {
  const poster = videoImagePoster(thumbUrl, lastFrameUrl);
  const captured = useCapturedVideoStill(videoStillSource("video", src, poster));
  const still = poster || captured;
  const nodeRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRefProp = useRef(videoRef);
  const surfaceTouch = useRef(false);
  const surfaceOrigin = useRef<{ x: number; y: number } | null>(null);
  const wideTouch = useRef(false);
  const fullTouch = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);
  const [wide, setWide] = useState(false);
  const [full, setFull] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [washKey, setWashKey] = useState(still ?? "");
  const [wash, setWash] = useState<string | null>(null);
  const [clockKey, setClockKey] = useState(src);
  if ((still ?? "") !== washKey) {
    setWashKey(still ?? "");
    setWash(null);
  }
  if (clockKey !== src) {
    setClockKey(src);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setWide(false);
  }

  const assignVideo = useCallback((node: HTMLVideoElement | null) => {
    nodeRef.current = node;
    const parent = videoRefProp.current;
    if (typeof parent === "function") {
      parent(node);
      return;
    }
    if (parent && typeof parent === "object") {
      (parent as { current: HTMLVideoElement | null }).current = node;
    }
  }, []);

  useEffect(() => {
    if (!still) return;
    let live = true;
    void downscaleStill(still).then((small) => {
      if (live && small) setWash(small);
    });
    return () => {
      live = false;
    };
  }, [still]);

  useEffect(() => {
    if (!autoPlay) return;
    const node = nodeRef.current;
    if (!node) return;
    void node.play().catch(() => {});
    return () => {
      node.pause();
    };
  }, [autoPlay]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    function onChange() {
      setFull(document.fullscreenElement === stageRef.current);
    }
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function remember(width: number, height: number, trust: boolean) {
    if (!(width > 0 && height > 0)) return;
    setRatio((current) => (trust || current == null ? width / height : current));
  }

  function noteDuration(value: number) {
    setDuration(Number.isFinite(value) && value > 0 ? value : 0);
  }

  function scrub(clientX: number, rect: DOMRect) {
    const node = nodeRef.current;
    if (!node) return;
    if (!seekVideo(node, clientX, rect.left, rect.width)) return;
    setTime(node.currentTime);
    noteDuration(node.duration);
  }

  function onTrackPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return;
    stopPlayerEvent(event);
    const track = event.currentTarget;
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // The pointer can already be gone. The click still seeks.
    }
    scrub(event.clientX, track.getBoundingClientRect());
  }

  function onTrackPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
    stopPlayerEvent(event);
    scrub(event.clientX, event.currentTarget.getBoundingClientRect());
  }

  function onSurfacePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    surfaceOrigin.current = { x: event.clientX, y: event.clientY };
  }

  function onSurfacePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    const origin = surfaceOrigin.current;
    surfaceOrigin.current = null;
    if (!origin) return;
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 40) return;
    if (event.currentTarget.closest("[data-gallery-pick]")) return;
    const node = nodeRef.current;
    if (!node) return;
    surfaceTouch.current = true;
    togglePlayback(node);
  }

  function onSurfaceClick(event: MouseEvent<HTMLDivElement>) {
    if (!surfaceTouch.current) return;
    surfaceTouch.current = false;
    stopPlayerEvent(event);
  }

  function onSurfaceKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    stopPlayerEvent(event);
    event.currentTarget.click();
  }

  function onWidePointerUp(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "mouse") {
      wideTouch.current = false;
      return;
    }
    if (!event.isPrimary) return;
    stopPlayerEvent(event);
    wideTouch.current = true;
    setWide((value) => !value);
  }

  function onWideClick(event: MouseEvent<HTMLButtonElement>) {
    stopPlayerEvent(event);
    if (wideTouch.current) {
      wideTouch.current = false;
      return;
    }
    setWide((value) => !value);
  }

  function onFullPointerUp(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "mouse") {
      fullTouch.current = false;
      return;
    }
    if (!event.isPrimary) return;
    stopPlayerEvent(event);
    fullTouch.current = true;
    togglePlayerFullscreen(stageRef.current, document);
  }

  function onFullClick(event: MouseEvent<HTMLButtonElement>) {
    stopPlayerEvent(event);
    if (fullTouch.current) {
      fullTouch.current = false;
      return;
    }
    togglePlayerFullscreen(stageRef.current, document);
  }

  function onTrackKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    stopPlayerEvent(event);
    const node = nodeRef.current;
    if (!node) return;
    const step = event.key === "ArrowRight" ? 1 : -1;
    const ratio = node.duration > 0 ? (node.currentTime + step) / node.duration : 0;
    if (!seekVideo(node, ratio, 0, 1)) return;
    setTime(node.currentTime);
  }

  const fit = enlargedClipFit(ratio);
  const frameStyle: CSSProperties | undefined =
    ratio != null ? ({ "--clip-ratio": String(ratio) } as CSSProperties) : undefined;
  const shownWash = wash || still;
  const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;

  return (
    <div
      ref={stageRef}
      className={`history-video-stage${playing ? " is-playing" : ""}${fit === "pending" ? "" : " is-sized"}${
        fit === "tall" ? " is-tall" : ""
      }${wide ? " is-wide" : ""}`}
      style={frameStyle}
    >
      {shownWash ? (
        <img
          className="history-video-wash"
          src={shownWash}
          alt=""
          aria-hidden
          draggable={false}
          style={{ pointerEvents: "none" }}
          onLoad={(event) => {
            const img = event.currentTarget;
            remember(img.naturalWidth, img.naturalHeight, false);
          }}
        />
      ) : null}
      {still ? (
        <img
          className="history-video-picture"
          src={still}
          alt=""
          draggable={false}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      <video
        ref={assignVideo}
        className="history-video-fit"
        src={src}
        poster={still || undefined}
        playsInline
        preload="metadata"
        autoPlay={autoPlay || undefined}
        draggable={false}
        style={{ pointerEvents: "none" }}
        onLoadedMetadata={(event) => {
          const node = event.currentTarget;
          remember(node.videoWidth, node.videoHeight, true);
          noteDuration(node.duration);
        }}
        onDurationChange={(event) => noteDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {playing ? null : <VideoPlayMark />}
      <div
        className="history-video-hit"
        role="button"
        tabIndex={0}
        aria-label={playing ? "Pause" : "Play"}
        onPointerDown={onSurfacePointerDown}
        onPointerUp={onSurfacePointerUp}
        onClick={onSurfaceClick}
        onKeyDown={onSurfaceKeyDown}
      />
      <div
        className="video-player-bar"
        onPointerDown={stopPlayerEvent}
        onClick={stopPlayerEvent}
        onKeyDown={stopPlayerEvent}
        onDragStart={(event) => {
          event.preventDefault();
          stopPlayerEvent(event);
        }}
      >
        <span className="video-player-time">{clipTimeLabel(time)}</span>
        <div
          className="video-player-track"
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round(duration))}
          aria-valuenow={Math.round(time)}
          aria-valuetext={clipTimeLabel(time)}
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onKeyDown={onTrackKeyDown}
        >
          <span className="video-player-line">
            <span className="video-player-fill" style={{ width: `${progress * 100}%` }} />
          </span>
        </div>
        <button
          type="button"
          className="video-player-btn"
          aria-label="Expand wide"
          aria-pressed={wide}
          onPointerUp={onWidePointerUp}
          onClick={onWideClick}
        >
          <WideIcon />
        </button>
        <button
          type="button"
          className="video-player-btn"
          aria-label={full ? "Leave full screen" : "Full screen"}
          aria-pressed={full}
          onPointerUp={onFullPointerUp}
          onClick={onFullClick}
        >
          <FullIcon />
        </button>
      </div>
    </div>
  );
}
