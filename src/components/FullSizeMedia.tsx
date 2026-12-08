import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { togglePlayback } from "../lib/enlarged-video";
import {
  acceptsSwipePointer,
  claimsSwipe,
  pointerHitsVideoControls,
  pointerSwipe,
  wheelSwipe,
  type WheelAccum,
} from "../lib/slide-swipe";
import { EnlargedVideo } from "./EnlargedVideo";
import { StagedStill } from "./StagedStill";

export function ExpandCorners() {
  return (
    <span className="expand-corners" aria-hidden>
      <span className="expand-corner expand-corner-tr" />
      <span className="expand-corner expand-corner-bl" />
    </span>
  );
}

export type FitMediaKind = "image" | "video";

export type FitSlide = {
  id: string;
  src: string;
  alt: string;
  mediaType?: FitMediaKind;
  poster?: string | null;
};

type Gesture = {
  id: number;
  x: number;
  y: number;
  axis: "pending" | "x";
};

function fitMediaKind(value: FitMediaKind | undefined): FitMediaKind {
  return value === "video" ? "video" : "image";
}

function OpenedVideoFrame({
  src,
  poster,
  autoPlay,
}: {
  src: string;
  poster?: string | null;
  autoPlay: boolean;
}) {
  return (
    <div
      className="opened-video-frame"
      onClick={(event) => {
        event.stopPropagation();
        const target = event.target;
        if (target instanceof Element && target.closest(".video-player-bar")) return;
        const node = event.currentTarget.querySelector("video");
        if (!(node instanceof HTMLVideoElement)) return;
        togglePlayback(node);
      }}
    >
      <EnlargedVideo src={src} thumbUrl={poster} autoPlay={autoPlay} />
    </div>
  );
}

function slideAt(slides: readonly FitSlide[], activeId: string | undefined, delta: number): FitSlide | null {
  if (slides.length === 0) return null;
  const index = slides.findIndex((slide) => slide.id === activeId);
  const from = index >= 0 ? index : 0;
  return slides[(from + delta + slides.length) % slides.length] ?? null;
}

export function FullSizeMedia({
  src,
  alt,
  onClose,
  slides = [],
  activeId,
  onSlide,
  onNeighbor,
  neighborPrev = false,
  neighborNext = false,
  mediaType,
  autoPlay = false,
}: {
  src: string;
  alt: string;
  onClose: () => void;
  slides?: FitSlide[];
  activeId?: string;
  onSlide?: (id: string) => void;
  /** Step to an item outside this set. The arrows then walk that sequence instead of wrapping. */
  onNeighbor?: (delta: -1 | 1) => void;
  neighborPrev?: boolean;
  neighborNext?: boolean;
  mediaType?: FitMediaKind;
  autoPlay?: boolean;
}) {
  const [actualSize, setActualSize] = useState(false);
  const [fittedSrc, setFittedSrc] = useState(src);
  const [dragging, setDragging] = useState(false);
  if (src !== fittedSrc) {
    setFittedSrc(src);
    setActualSize(false);
  }
  const backdropRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const active = slides.find((slide) => slide.id === activeId);
  const kind = fitMediaKind(active?.mediaType ?? mediaType);
  const poster = active?.poster ?? null;
  const slideKey = active?.id ?? src;
  const slideCycle = !actualSize && slides.length > 1 && Boolean(onSlide) && !onNeighbor;
  const canPrev = slideCycle || (!actualSize && Boolean(onNeighbor) && neighborPrev);
  const canNext = slideCycle || (!actualSize && Boolean(onNeighbor) && neighborNext);
  const canCycle = canPrev || canNext;
  const current: FitSlide = active ?? { id: slideKey, src, alt, mediaType: kind, poster };

  const step = useCallback(
    (delta: number) => {
      if (onNeighbor) {
        if (delta < 0 && !neighborPrev) return;
        if (delta > 0 && !neighborNext) return;
        if (delta === 0) return;
        onNeighbor(delta < 0 ? -1 : 1);
        return;
      }
      if (!canCycle || !onSlide || delta === 0) return;
      const upcoming = slideAt(slides, activeId, delta);
      if (upcoming) onSlide(upcoming.id);
    },
    [canCycle, slides, activeId, onSlide, onNeighbor, neighborPrev, neighborNext],
  );
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (typeof document !== "undefined" && document.fullscreenElement) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (!canCycle) return;
      const keyTarget = event.target;
      if (keyTarget instanceof Element && keyTarget.closest(".video-player-bar")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.key === "ArrowLeft" && !canPrev) return;
      if (event.key === "ArrowRight" && !canNext) return;
      event.preventDefault();
      event.stopPropagation();
      stepRef.current(event.key === "ArrowLeft" ? -1 : 1);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, canCycle, canPrev, canNext]);

  useEffect(() => {
    const node = backdropRef.current;
    if (!node || !canCycle) return;
    const accum: WheelAccum = { x: 0, y: 0, locked: false };
    let resetTimer = 0;
    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const delta = wheelSwipe(accum, event.deltaX, event.deltaY, event.deltaMode);
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        accum.x = 0;
        accum.y = 0;
        accum.locked = false;
      }, 320);
      if (horizontal || accum.locked || delta !== 0) event.preventDefault();
      stepRef.current(delta);
    }
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", onWheel);
      window.clearTimeout(resetTimer);
    };
  }, [canCycle]);

  function blocksSwipe(event: PointerEvent<HTMLDivElement>): boolean {
    const target = event.target;
    if (!(target instanceof Element)) return false;
    if (target.closest("button, a, input, textarea, select, audio, .video-player-bar")) return true;
    const video = target.closest("video");
    if (!video) return false;
    const rect = video.getBoundingClientRect();
    return pointerHitsVideoControls(event.clientY, rect.top, rect.height);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (!canCycle || !event.isPrimary || !acceptsSwipePointer(event.pointerType)) return;
    if (blocksSwipe(event)) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: "pending" };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.axis === "pending") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        gesture.current = null;
        return;
      }
      start.axis = "x";
    }
    // A finger tap jitters. Taking the pointer here used to steal the click
    // from play, the track, and the bar. Claim it only once it is a real swipe.
    if (suppressClick.current || !claimsSwipe(dx, dy)) return;
    suppressClick.current = true;
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail if the pointer already ended. The swipe still
      // completes when the finger lifts over the lightbox.
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || start.id !== event.pointerId) return;
    if (start.axis !== "x") return;
    setDragging(false);
    step(pointerSwipe(start, { x: event.clientX, y: event.clientY }));
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    gesture.current = null;
    setDragging(false);
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function renderSlide(slide: FitSlide, interactive: boolean) {
    const poster = slide.poster ?? null;
    const slideKind = fitMediaKind(slide.mediaType);
    if (slideKind === "video") {
      return (
        <OpenedVideoFrame
          key={slide.id}
          src={slide.src}
          poster={poster}
          autoPlay={interactive && autoPlay}
        />
      );
    }
    if (interactive && actualSize) {
      return (
        <img
          src={slide.src}
          alt={slide.alt}
          title="Fit to the window"
          onClick={(event) => {
            event.stopPropagation();
            setActualSize((value) => !value);
          }}
        />
      );
    }
    return (
      <StagedStill
        thumb={poster}
        full={slide.src}
        alt={interactive ? slide.alt : ""}
        title={interactive ? "Actual size" : undefined}
        scale
        onClick={
          interactive
            ? (event) => {
                event.stopPropagation();
                setActualSize((value) => !value);
              }
            : undefined
        }
      />
    );
  }

  return createPortal(
    <div
      ref={backdropRef}
      className={`fullsize-backdrop${actualSize ? " is-actual" : ""}${canCycle ? " is-swipeable" : ""}${dragging ? " is-dragging" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={onClickCapture}
      onClick={onClose}
    >
      {/* The small thumb, blurred, fills the space around the fitted media instead of a plain backdrop. */}
      {poster ? <img className="fullsize-wash" src={poster} alt="" aria-hidden draggable={false} /> : null}
      <button type="button" className="icon-btn fullsize-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      {canPrev ? (
        <button
          type="button"
          className="icon-btn fullsize-nav is-prev"
          aria-label="Previous"
          onClick={(event) => {
            event.stopPropagation();
            step(-1);
          }}
        >
          ‹
        </button>
      ) : null}
      {canNext ? (
        <button
          type="button"
          className="icon-btn fullsize-nav is-next"
          aria-label="Next"
          onClick={(event) => {
            event.stopPropagation();
            step(1);
          }}
        >
          ›
        </button>
      ) : null}
      {canCycle ? (
        <div className="fullsize-stage">
          <div className="fullsize-track">
            <div className="fullsize-slide">{renderSlide(current, true)}</div>
          </div>
        </div>
      ) : kind === "video" ? (
        <OpenedVideoFrame key={slideKey} src={src} poster={poster} autoPlay={autoPlay} />
      ) : (
        renderSlide(current, true)
      )}
    </div>,
    document.body,
  );
}
