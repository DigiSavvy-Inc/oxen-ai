import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GallerySummary } from "../lib/api";
import { mentionChipLabel, mentionToken } from "../lib/api";
import {
  CAST_ENTRY_DRAG_TYPE,
  castHoverSrc,
  hoverPreviewEnabled,
  placeCastPreview,
  type CastHoverPreview,
} from "../lib/cast-preview";
import {
  castSummaryLabel,
  type CastEntry,
  type CastItem,
  type CastSelection,
} from "../lib/cast";
import { filesFromList } from "../lib/files";
import { NAME_FILTER_EMPTY, nameMatches } from "../lib/name-filter";
import { useTileReorder } from "../lib/tile-reorder";
import type { MediaRole } from "../../worker/schema";
import { GalleryRoleSelect } from "./GalleryRoleSelect";
import { GalleryThumb } from "./GalleryThumb";
import { NameFilterField } from "./NameFilterField";

type Props = {
  entries: CastEntry[];
  items: CastItem[];
  selection: CastSelection;
  budget: number;
  modelCaps: Record<"image" | "video" | "audio", number> | null;
  galleries: GallerySummary[];
  busy: boolean;
  notice: string | null;
  dropAccept: string;
  onBudgetChange: (budget: number) => void;
  onToggleEntry: (entryId: string, active: boolean) => void;
  onRemoveEntry: (entryId: string) => void;
  onMoveEntry: (from: number, to: number) => void;
  onToggleItem: (item: CastItem, active: boolean) => void;
  onRemoveItem: (item: CastItem) => void;
  onRoleChange: (item: CastItem, role: MediaRole) => void;
  onAddGallery: (galleryId: string) => void;
  onAddFiles: (files: File[]) => void;
  onOpenLibrary: () => void;
  onOpenGallery: (galleryId: string) => void;
};

function entryItems(items: CastItem[], entryId: string): CastItem[] {
  return items.filter((item) => item.entryId === entryId);
}

function pausePreviewMedia(root: HTMLElement | null) {
  if (!root) return;
  for (const node of root.querySelectorAll("audio, video")) {
    const media = node as HTMLMediaElement;
    media.pause();
  }
}

export function ProjectCast(props: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [galleryFind, setGalleryFind] = useState("");
  const [budgetDraft, setBudgetDraft] = useState<string | null>(null);
  const [hover, setHover] = useState<CastHoverPreview | null>(null);
  const [hoverPos, setHoverPos] = useState<{ left: number; top: number } | null>(null);
  const [hoverLayout, setHoverLayout] = useState(0);
  const hoverAnchor = useRef<HTMLElement | null>(null);
  const hoverTip = useRef<HTMLDivElement | null>(null);
  const hoverClose = useRef<number | null>(null);
  const attachedIds = new Set(props.selection.attached.map((item) => item.id));
  const skippedIds = new Set(props.selection.skipped.map((item) => item.id));
  const unassigned = props.galleries.filter(
    (gallery) => !props.entries.some((entry) => entry.type === "gallery" && entry.id === gallery.id),
  );
  const listedGalleries = unassigned.filter((gallery) => nameMatches(gallery.name, galleryFind));
  const capLine = props.modelCaps
    ? (["image", "video", "audio"] as const)
        .filter((kind) => props.modelCaps![kind] > 0)
        .map((kind) => `${props.modelCaps![kind]} ${kind}`)
        .join(", ")
    : "";
  const reorder = useTileReorder({
    items: props.entries,
    axis: "y",
    dragType: CAST_ENTRY_DRAG_TYPE,
    enabled: !props.busy,
    onReorder: props.onMoveEntry,
    onDragChange: (dragging) => {
      if (dragging) closeHover();
    },
  });

  function toggleCollapsed(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function commitBudget() {
    if (budgetDraft == null) return;
    const value = Math.round(Number(budgetDraft));
    setBudgetDraft(null);
    if (!Number.isFinite(value) || value < 1 || value > 96 || value === props.budget) return;
    props.onBudgetChange(value);
  }

  function cancelHoverClose() {
    if (hoverClose.current == null) return;
    window.clearTimeout(hoverClose.current);
    hoverClose.current = null;
  }

  function closeHover() {
    cancelHoverClose();
    pausePreviewMedia(hoverTip.current);
    hoverAnchor.current = null;
    setHover(null);
    setHoverPos(null);
  }

  function scheduleHoverClose() {
    cancelHoverClose();
    hoverClose.current = window.setTimeout(() => closeHover(), 80);
  }

  function openHover(item: CastItem, anchor: HTMLElement) {
    if (!hoverPreviewEnabled() || reorder.dragging) return;
    const src = castHoverSrc(item);
    if (!src) return;
    cancelHoverClose();
    hoverAnchor.current = anchor;
    const token = mentionToken(item.kind, item.number - 1);
    setHover({ id: item.id, kind: item.kind, name: item.name, token, src });
    setHoverPos(null);
  }

  useLayoutEffect(() => {
    const anchor = hoverAnchor.current;
    const tip = hoverTip.current;
    if (!hover || !anchor || !tip) return;
    const card = anchor.closest(".cast-group") ?? anchor;
    const next = placeCastPreview(
      card.getBoundingClientRect(),
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setHoverPos((current) =>
      current && current.left === next.left && current.top === next.top ? current : next,
    );
  }, [hover, hoverLayout]);

  useEffect(() => {
    if (!hover) return;
    const bump = () => setHoverLayout((n) => n + 1);
    window.addEventListener("resize", bump);
    window.addEventListener("scroll", bump, true);
    return () => {
      window.removeEventListener("resize", bump);
      window.removeEventListener("scroll", bump, true);
    };
  }, [hover]);

  useEffect(() => () => closeHover(), []);

  function renderHoverMedia(preview: CastHoverPreview) {
    switch (preview.kind) {
      case "audio":
        return <audio src={preview.src} controls preload="metadata" />;
      case "video":
        return (
          <video
            src={preview.src}
            controls
            playsInline
            preload="metadata"
            onLoadedData={(event) => {
              event.currentTarget.pause();
              setHoverLayout((n) => n + 1);
            }}
          />
        );
      case "image":
        return <img src={preview.src} alt="" onLoad={() => setHoverLayout((n) => n + 1)} />;
      default: {
        const _never: never = preview.kind;
        return _never;
      }
    }
  }

  function renderTile(item: CastItem) {
    const token = mentionToken(item.kind, item.number - 1);
    const attached = attachedIds.has(item.id);
    const skipped = item.active && skippedIds.has(item.id);
    const state = !item.active ? "Off" : attached ? "Attached" : skipped ? "Model can’t take it" : "Over budget";
    return (
      <div
        key={item.id}
        className={`cast-tile${item.active ? "" : " is-off"}${attached ? " is-attached" : ""}`}
        title={`${token} · ${item.name} · ${state}`}
      >
        <div
          className="cast-tile-media"
          onMouseEnter={(event) => openHover(item, event.currentTarget)}
          onMouseLeave={scheduleHoverClose}
        >
          <GalleryThumb kind={item.kind} name={item.name} preview={item.preview} slot="tile" />
        </div>
        <span className="cast-tile-number">{mentionChipLabel(token)}</span>
        <label className="cast-tile-toggle" title={item.active ? "Active. Click to turn off." : "Off. Click to turn on."}>
          <input
            type="checkbox"
            checked={item.active}
            aria-label={`${item.active ? "Turn off" : "Turn on"} ${token}`}
            disabled={props.busy}
            onChange={(event) => props.onToggleItem(item, event.target.checked)}
          />
        </label>
        <button
          type="button"
          className="gallery-remove cast-tile-remove"
          aria-label={`Remove ${token} from the references`}
          title="Remove from the references. Later numbers move up."
          disabled={props.busy}
          onClick={() => props.onRemoveItem(item)}
        >
          ×
        </button>
        <div className="cast-tile-foot">
          {item.kind !== "audio" ? (
            <GalleryRoleSelect
              name={token}
              role={item.role}
              onChange={(role) => props.onRoleChange(item, role)}
            />
          ) : (
            <span className="cast-tile-kind">Audio</span>
          )}
          <span className={`cast-tile-state${attached ? " is-on" : ""}`}>{state}</span>
        </div>
      </div>
    );
  }

  return (
    <section className="cast-panel" aria-label="References">
      <div className="cast-summary">
        <strong>{castSummaryLabel(props.selection)}</strong>
        <label className="cast-budget">
          Budget
          <input
            className="field"
            type="number"
            min={1}
            max={96}
            inputMode="numeric"
            aria-label="Reference budget"
            value={budgetDraft ?? String(props.budget)}
            disabled={props.busy}
            onChange={(event) => setBudgetDraft(event.target.value)}
            onBlur={commitBudget}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
      </div>
      <p className="cast-caps">
        {props.modelCaps
          ? capLine
            ? `The model takes up to ${capLine}.`
            : "Pick a model that takes references to attach them."
          : "Pick a model to see its reference limit."}
        {props.selection.overBudget > 0 ? ` ${props.selection.overBudget} over budget.` : ""}
        {props.selection.skipped.length > 0 ? ` ${props.selection.skipped.length} skipped for this model.` : ""}
      </p>
      {props.notice ? <p className="cast-notice" role="status">{props.notice}</p> : null}
      {props.entries.length === 0 ? (
        <p className="project-rail-empty">
          No references yet. Add a gallery or drop files; the project numbers them in the order they arrive.
        </p>
      ) : null}
      <div className="cast-groups" {...reorder.set}>
        {props.entries.map((entry, index) => {
          const members = entryItems(props.items, entry.id);
          const isGallery = entry.type === "gallery";
          const open = !collapsed.has(entry.id);
          const label = isGallery ? entry.name : entry.name;
          const drag = reorder.tile(index, entry);
          return (
            <div
              key={entry.id}
              className={`cast-group${entry.active ? "" : " is-off"}${drag.dragging ? " is-dragging" : ""}${
                drag.side === "before" ? " is-drop-before" : ""
              }${drag.side === "after" ? " is-drop-after" : ""}`}
              {...drag.handlers}
            >
              <div className="cast-group-head">
                <span className="cast-group-grip" aria-hidden title="Drag to reorder">
                  ⋮⋮
                </span>
                {isGallery ? (
                  <button
                    type="button"
                    className="project-rail-expand"
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
                    onClick={() => toggleCollapsed(entry.id)}
                  >
                    {open ? "▾" : "▸"}
                  </button>
                ) : (
                  <span className="cast-group-dot" aria-hidden>
                    ·
                  </span>
                )}
                <span className="cast-group-title">
                  {isGallery ? (
                    <button
                      type="button"
                      className="cast-group-link"
                      title="Open this gallery in the Library"
                      onClick={() => props.onOpenGallery(entry.id)}
                    >
                      {label}
                    </button>
                  ) : (
                    label
                  )}
                  <span className="cast-group-count">
                    {isGallery
                      ? ` · ${members.length}`
                      : ` · ${mentionChipLabel(mentionToken(entry.kind, (members[0]?.number ?? 1) - 1))}`}
                  </span>
                </span>
                <div className="cast-group-actions">
                  <button
                    type="button"
                    className="ghost-btn cast-move"
                    aria-label={`Move ${label} up`}
                    title="Move up. The prompt stays as written."
                    disabled={props.busy || index === 0}
                    onClick={() => props.onMoveEntry(index, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="ghost-btn cast-move"
                    aria-label={`Move ${label} down`}
                    title="Move down. The prompt stays as written."
                    disabled={props.busy || index === props.entries.length - 1}
                    onClick={() => props.onMoveEntry(index, index + 1)}
                  >
                    ↓
                  </button>
                  <label className="cast-switch" title={entry.active ? "Active. Click to turn off." : "Off. Click to turn on."}>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={entry.active}
                      aria-label={`${entry.active ? "Turn off" : "Turn on"} ${label}`}
                      disabled={props.busy}
                      onChange={(event) => props.onToggleEntry(entry.id, event.target.checked)}
                    />
                    <span />
                  </label>
                  <button
                    type="button"
                    className="gallery-close"
                    aria-label={`Remove ${label} from the project`}
                    title="Remove from the project. Later numbers move up."
                    disabled={props.busy}
                    onClick={() => props.onRemoveEntry(entry.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
              {open ? (
                members.length === 0 ? (
                  <p className="project-rail-empty">This gallery is empty.</p>
                ) : (
                  <div className="cast-grid">{members.map(renderTile)}</div>
                )
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="cast-add">
        <button
          type="button"
          className="ghost-btn"
          disabled={props.busy || unassigned.length === 0}
          onClick={() => {
            setGalleryFind("");
            setPicking((value) => !value);
          }}
        >
          Add gallery
        </button>
        <label className="ghost-btn">
          Drop files
          <input
            type="file"
            accept={props.dropAccept || undefined}
            multiple
            disabled={props.busy}
            onChange={(event) => {
              props.onAddFiles(filesFromList(event.target.files));
              event.target.value = "";
            }}
          />
        </label>
        <button type="button" className="ghost-btn" disabled={props.busy} onClick={props.onOpenLibrary}>
          From Library
        </button>
      </div>
      {picking && unassigned.length > 0 ? (
        <div className="cast-gallery-pick">
          <NameFilterField value={galleryFind} onChange={setGalleryFind} label="Filter galleries" />
          {listedGalleries.length === 0 ? (
            <p className="history-gallery-note">{NAME_FILTER_EMPTY}</p>
          ) : (
            <ul>
              {listedGalleries.map((gallery) => (
                  <li key={gallery.id}>
                    <button
                      type="button"
                      className="project-session"
                      onClick={() => {
                        props.onAddGallery(gallery.id);
                        setGalleryFind("");
                        setPicking(false);
                      }}
                    >
                      {gallery.name}
                      {gallery.count != null ? <span className="cast-group-count"> · {gallery.count}</span> : null}
                    </button>
                  </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      {hover
        ? createPortal(
            <div
              ref={hoverTip}
              className={`cast-hover${hover.kind === "image" ? " is-image" : " is-player"}`}
              style={{
                left: hoverPos?.left ?? 0,
                top: hoverPos?.top ?? 0,
                visibility: hoverPos ? "visible" : "hidden",
              }}
              role="tooltip"
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
            >
              {renderHoverMedia(hover)}
              <span>{hover.name}</span>
              <span>{mentionChipLabel(hover.token)}</span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
