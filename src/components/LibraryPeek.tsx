import { useState } from "react";
import { useCapturedVideoStill } from "../lib/use-video-still";
import { videoImagePoster } from "../lib/video-still";
import { VideoTileStill } from "./VideoTileStill";
import { MODE_LABELS, type Generation, type GenerationMode } from "../lib/api";
import { isActiveGeneration } from "../lib/batches";
import { libraryRefFromGeneration } from "../lib/library-refs";
import type { DeleteScope } from "../lib/media-delete";
import { CopyPrompt } from "./CopyPrompt";
import { DeleteMenu } from "./DeleteMenu";
import { ExpandCorners, FullSizeMedia, type FitSlide } from "./FullSizeMedia";
import { LastFrameStill } from "./LastFrameStill";
import { Loader } from "./Loader";
import { PanelPlaceSwitch } from "./PanelPlace";
import { elsewhereLabel, recordCostLabel, recordProviderLabel } from "../lib/providers";
import { TagEditor } from "./Canvas";

function fitSlides(variants: Generation[]): FitSlide[] {
  return variants.flatMap((item) => {
    if (item.mediaType !== "image" || item.status !== "succeeded" || !item.resultUrl) return [];
    return [{
      id: item.id,
      src: item.resultUrl,
      alt: item.prompt || "Library item",
      poster: item.thumbUrl || null,
    }];
  });
}

function PeekVideo({
  src,
  thumbUrl,
  lastFrameUrl,
}: {
  src: string;
  thumbUrl?: string | null;
  lastFrameUrl?: string | null;
}) {
  const poster = videoImagePoster(thumbUrl, lastFrameUrl);
  const captured = useCapturedVideoStill(poster ? null : src);
  const frame = poster || captured;
  return <video src={src} poster={frame || undefined} controls playsInline />;
}

function PeekVariantThumb({ item, index }: { item: Generation; index: number }) {
  if (item.mediaType === "video") {
    return (
      <VideoTileStill
        mediaType={item.mediaType}
        thumbUrl={item.thumbUrl}
        lastFrameUrl={item.lastFrameUrl}
        resultUrl={item.resultUrl}
        fallback={<span>{index + 1}</span>}
      />
    );
  }
  if (item.thumbUrl || item.lastFrameUrl) {
    return <img src={item.thumbUrl || item.lastFrameUrl || ""} alt="" />;
  }
  if (item.resultUrl) return <img src={item.resultUrl} alt="" />;
  return <span>{index + 1}</span>;
}

function PeekStill({ generation }: { generation: Generation }) {
  const thumb = generation.thumbUrl || null;
  const full = generation.resultUrl || "";
  const [sharp, setSharp] = useState(false);
  const staged = Boolean(thumb && thumb !== full);

  return (
    <>
      <img
        src={staged ? thumb! : full}
        alt={generation.prompt || "Library item"}
        decoding={staged ? "sync" : "async"}
      />
      {staged ? (
        <img
          key={generation.id}
          className={`library-peek-sharp${sharp ? " is-ready" : ""}`}
          src={full}
          alt=""
          aria-hidden
          decoding="async"
          onLoad={() => setSharp(true)}
        />
      ) : null}
    </>
  );
}

export function LibraryPeek({
  generation,
  variants,
  attachedIds,
  attachSupported,
  onClose,
  onAttach,
  onSelectVariant,
  onDownload,
  onRemove,
  onTagsChange,
  providerNames = false,
}: {
  /** More than one provider key is saved, so Oxen runs are named too (#92). */
  providerNames?: boolean;
  generation: Generation;
  variants: Generation[];
  attachedIds: Set<string>;
  attachSupported: boolean;
  onClose: () => void;
  onAttach: (item: Generation) => void;
  onSelectVariant: (id: string) => void;
  onDownload?: () => void;
  onRemove?: (ids: string[], scope: DeleteScope) => void;
  /** Tags on this run, edited here as on the canvas. */
  onTagsChange?: (id: string, tags: string[]) => void;
}) {
  const label = MODE_LABELS[generation.mode as GenerationMode] || generation.mode;
  const ready = Boolean(libraryRefFromGeneration(generation));
  const canAttach = ready && attachSupported;
  const attached = attachedIds.has(generation.id);
  const showStrip = variants.length > 1;
  const [fitOpen, setFitOpen] = useState(false);
  const slides = fitSlides(variants);
  // A generation keeps only the real charge; the estimate shown before a run is not stored with it.
  const cost = recordCostLabel({ estimate: null, actual: generation.actualCostUsd ?? null });
  const providerText = recordProviderLabel(generation.provider, generation.providerHost, providerNames);
  const kindLabel =
    generation.mediaType === "video"
      ? "video"
      : generation.mediaType === "audio"
        ? "audio"
        : "images";

  function attach(item: Generation) {
    if (!libraryRefFromGeneration(item) || !attachSupported) return;
    onSelectVariant(item.id);
    onAttach(item);
  }

  return (
    <aside className="library-peek" aria-label="Library item">
      <div className="library-peek-head">
        <div className="library-peek-copy">
          <strong>{label}</strong>
          <span>{generation.model}</span>
          {providerText ? <small className="library-peek-provider">{providerText}</small> : null}
          {cost ? <small className="library-peek-cost">Cost {cost}</small> : null}
        </div>
        <div className="library-peek-tools">
          <PanelPlaceSwitch />
          <button
            type="button"
            className="icon-btn"
            aria-label="Close library item"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>
      <div className="library-peek-body">
        <div className={`library-peek-media${attached ? " is-attached" : ""}`}>
          <div className="library-peek-frame">
            {generation.mediaType === "video" && generation.resultUrl ? (
              <div className="last-frame-pair">
                {generation.lastFrameUrl ? <LastFrameStill src={generation.lastFrameUrl} /> : null}
                <PeekVideo
                  src={generation.resultUrl}
                  thumbUrl={generation.thumbUrl}
                  lastFrameUrl={generation.lastFrameUrl}
                />
              </div>
            ) : generation.mediaType === "audio" && generation.resultUrl ? (
              <audio className="result-audio" src={generation.resultUrl} controls preload="metadata" />
            ) : generation.resultUrl ? (
              <button
                type="button"
                className="library-peek-hit"
                onClick={() => setFitOpen(true)}
                title="View full size"
                aria-label="View full size"
              >
                <PeekStill key={generation.id} generation={generation} />
                <ExpandCorners />
              </button>
            ) : isActiveGeneration(generation) ? (
              <Loader size="md" label={generation.status} />
            ) : (
              <span className="library-peek-missing">
                {generation.status === "succeeded" ? "Media unavailable" : generation.status}
              </span>
            )}
          </div>
          {ready ? (
            <button
              type="button"
              className="library-peek-action"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => attach(generation)}
              disabled={!canAttach}
              title={
                canAttach
                  ? "Attach as reference"
                  : `This model doesn't accept ${kindLabel}`
              }
            >
              {attached
                ? "Attached"
                : canAttach
                  ? "Click to attach"
                  : `Can't attach ${kindLabel}`}
            </button>
          ) : null}
        </div>
        {showStrip ? (
          <div className="library-peek-thumbs" role="list" aria-label="Variations">
            {variants.map((item, index) => {
              const variantReady = Boolean(libraryRefFromGeneration(item));
              const isCurrent = item.id === generation.id;
              const isAttached = attachedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  role="listitem"
                  className={`library-peek-thumb${isCurrent ? " active" : ""}${isAttached ? " is-attached" : ""}`}
                >
                  <button
                    type="button"
                    className="library-peek-thumb-hit"
                    disabled={!variantReady}
                    title={variantReady ? `Show variation ${index + 1}` : `Variation ${index + 1}`}
                    aria-label={
                      variantReady
                        ? `Show variation ${index + 1}`
                        : `Variation ${index + 1}, ${item.status}`
                    }
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => onSelectVariant(item.id)}
                  >
                    <PeekVariantThumb item={item} index={index} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
        {fitOpen && generation.resultUrl && generation.mediaType !== "video" ? (
          <FullSizeMedia
            src={generation.resultUrl}
            alt={generation.prompt || "Library item"}
            onClose={() => setFitOpen(false)}
            slides={slides}
            activeId={generation.id}
            onSlide={onSelectVariant}
          />
        ) : null}
        <div className="library-peek-tools">
            {/* Slots for #99, as under the result. */}
            <button type="button" className="ghost-btn" disabled title="Coming with #99">
              Extend
            </button>
            <button type="button" className="ghost-btn" disabled title="Coming with #99">
              Edit
            </button>
            {onDownload && generation.resultUrl ? (
              <button type="button" className="ghost-btn" onClick={onDownload}>
                Download
              </button>
            ) : null}
            {onRemove ? (
              <DeleteMenu
                className="ghost-btn library-peek-remove"
                count={1}
                elsewhere={elsewhereLabel([generation])}
                onChoose={(scope) => onRemove([generation.id], scope)}
              />
            ) : null}
        </div>
        {generation.prompt ? (
          <CopyPrompt prompt={generation.prompt} className="library-peek-prompt" />
        ) : null}
        {onTagsChange ? (
          <TagEditor tags={generation.tags ?? []} onChange={(tags) => onTagsChange(generation.id, tags)} />
        ) : null}
      </div>
    </aside>
  );
}
