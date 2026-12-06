import type { Generation } from "../lib/api";
import { coverGeneration, isActiveGeneration, type GenerationBatch } from "../lib/batches";
import { videoImagePoster } from "../lib/video-still";

type RunState = "queued" | "rendering" | "failed" | "done";

function runState(items: Generation[]): RunState {
  const active = items.filter(isActiveGeneration);
  if (active.length > 0) return active.some((item) => item.status !== "queued") ? "rendering" : "queued";
  return items.some((item) => item.status === "succeeded") ? "done" : "failed";
}

function runKind(item: Generation | undefined): string {
  if (item?.mediaType === "video") return "Video";
  if (item?.mediaType === "audio") return "Audio";
  if (item?.mediaType === "image") return "Image";
  return "Media";
}

/** The small generated thumbnail only, never the full file. */
function runThumb(item: Generation | undefined): string | null {
  if (!item || item.status !== "succeeded") return null;
  if (item.mediaType === "video") return videoImagePoster(item.thumbUrl, item.lastFrameUrl);
  if (item.mediaType === "image") return item.thumbUrl || null;
  return null;
}

const STATE_TEXT: Record<Exclude<RunState, "done">, string> = {
  queued: "Queued",
  rendering: "Rendering",
  failed: "Failed",
};

function runLabel(kind: string, state: RunState, outputs: number): string {
  if (state !== "done") return `${kind} run, ${STATE_TEXT[state].toLowerCase()}`;
  return `${kind} run, ${outputs} ${outputs === 1 ? "output" : "outputs"}`;
}

/** One tile per run in this session, newest first. Not rendered when the session has no runs. */
export function RunsGrid({
  runs,
  currentId,
  onSelect,
}: {
  runs: GenerationBatch[];
  /** The output on the canvas. Its run is marked current. */
  currentId: string | null;
  onSelect: (id: string) => void;
}) {
  if (runs.length === 0) return null;
  return (
    <section className="runs" aria-label="Runs">
      <h3 className="runs-title">Runs</h3>
      <div className="runs-grid">
        {runs.map((run) => {
          const first = run.items[0];
          if (!first) return null;
          const cover = coverGeneration(run.items);
          const state = runState(run.items);
          const kind = runKind(cover);
          const thumb = state === "done" ? runThumb(cover) : null;
          const current = Boolean(currentId && run.items.some((item) => item.id === currentId));
          return (
            <button
              key={run.id}
              type="button"
              className={`runs-tile is-${state}${current ? " is-current" : ""}`}
              aria-label={runLabel(kind, state, run.items.length)}
              aria-current={current ? "true" : undefined}
              onClick={() => onSelect(first.id)}
            >
              {thumb ? (
                <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} />
              ) : (
                <span className="runs-tile-text">{state === "done" ? kind : STATE_TEXT[state]}</span>
              )}
              {state === "done" && run.items.length > 1 ? (
                <span className="runs-tile-count" aria-hidden>
                  {run.items.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
