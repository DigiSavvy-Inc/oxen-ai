import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  acceptsSwipePointer,
  pointerHitsVideoControls,
  pointerSwipe,
  wheelSwipe,
  type WheelAccum,
} from "../lib/slide-swipe";
import { StagedStill, StagedVideo } from "./StagedStill";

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
  mediaType,
  autoPlay = false,
}: {
  src: string;
  alt: string;
  onClose: () => void;
  slides?: FitSlide[];
  activeId?: string;
  onSlide?: (id: string) => void;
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
  const canCycle = !actualSize && slides.length > 1 && Boolean(onSlide);
  const current: FitSlide = active ?? { id: slideKey, src, alt, mediaType: kind, poster };

  const step = useCallback(
    (delta: number) => {
      if (!canCycle || !onSlide || delta === 0) return;
      const upcoming = slideAt(slides, activeId, delta);
      if (upcoming) onSlide(upcoming.id);
    },
    [canCycle, slides, activeId, onSlide],
  );
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (!canCycle) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      stepRef.current(event.key === "ArrowLeft" ? -1 : 1);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, canCycle]);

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
    if (target.closest("button, a, input, textarea, select, audio")) return true;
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
      suppressClick.current = true;
      setDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture can fail if the pointer already ended. The swipe still
        // completes when the finger lifts over the lightbox.
      }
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
        <StagedVideo
          src={slide.src}
          poster={poster}
          label={slide.alt}
          controls={interactive}
          autoPlay={interactive && autoPlay}
          playsInline
          preload="metadata"
          muted={!interactive}
          scale
          onClick={interactive ? (event) => event.stopPropagation() : undefined}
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
      <button type="button" className="icon-btn fullsize-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      {canCycle ? (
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
      {canCycle ? (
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
        <StagedVideo
          key={slideKey}
          src={src}
          poster={poster}
          label={alt}
          controls
          autoPlay={autoPlay}
          playsInline
          preload="metadata"
          scale
          onClick={(event) => event.stopPropagation()}
        />
      ) : (
        renderSlide(current, true)
      )}
    </div>,
    document.body,
  );
}
