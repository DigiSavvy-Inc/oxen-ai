import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import type { GallerySummary } from "../lib/api";
import { GALLERY_CARD_DRAG_TYPE } from "../lib/collections";
import type { GalleryDraftItem } from "../lib/gallery-draft";
import { GALLERY_IMPORT_NEW } from "../lib/gallery-import";
import { galleryImageMatch, galleryListMatch } from "../lib/gallery-search";
import { gallerySwipeSlides } from "../lib/gallery-slides";
import { fileDragOffered, historyDragOffered, readHistoryDrag } from "../lib/history-drag";
import type { DeleteScope } from "../lib/media-delete";
import type { SlotAddItem, SlotAddNotice, SlotChoice } from "../lib/slot-add";
import { useTileReorder } from "../lib/tile-reorder";
import type { CollectionControls } from "../lib/use-collections";
import type { MediaRole } from "../../worker/schema";
import { CollectionSections, MoveToCollection, type MoveOrder } from "./CollectionSections";
import { elsewhereLabel } from "../lib/providers";
import { DeleteMenu } from "./DeleteMenu";
import { FullSizeMedia } from "./FullSizeMedia";
import { GalleryPickMenu } from "./GalleryPickMenu";
import { Loader } from "./Loader";
import { GalleryMentionFields } from "./GalleryMentionFields";
import { GalleryRoleSelect } from "./GalleryRoleSelect";
import { GallerySections } from "./GallerySections";
import { GalleryThumb } from "./GalleryThumb";
import { SlotAddActions } from "./SlotAddActions";

export type GalleryPlace = {
  ids: string[];
  mode: "copy" | "move";
  targetId: string | null;
  newName: string;
};

type Props = {
  summaries: GallerySummary[];
  /** True while the gallery list request is still out. An empty list then is not "no galleries". */
  loading?: boolean;
  detail: boolean;
  galleryId: string | null;
  name: string;
  /** For people. Not sent to the model. */
  caption?: string;
  handle: string;
  take: number;
  onHandleChange: (value: string) => void;
  onTakeChange: (value: number) => void;
  onCaptionChange?: (value: string) => void;
  onLabelChange: (index: number, label: string) => void;
  onNoteChange?: (index: number, note: string) => void;
  /** One note on every selected image. Empty clears them. */
  onSetNote?: (ids: string[], note: string) => void;
  items: GalleryDraftItem[];
  saving: boolean;
  adding: boolean;
  status: string | null;
  skipped: string[];
  accept: string;
  dropLabel: string;
  onAddFiles: (files: FileList | File[] | null) => void;
  /** Import into a chosen gallery, or create one when the id is empty or New gallery. */
  onImportInto?: (galleryId: string, files: File[], name: string) => void;
  onDropHistory: (ids: string[]) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onNameChange: (value: string) => void;
  onSave: () => void;
  onAttach: (items?: GalleryDraftItem[]) => void;
  attachedKeys?: ReadonlySet<string>;
  onRemove: (index: number) => void;
  onReorder: (from: number, to: number) => void;
  onTileDrag?: (dragging: boolean) => void;
  onRoleChange: (index: number, role: MediaRole) => void;
  onFeature: (index: number) => void;
  onDelete: () => void;
  onRenameGallery: (id: string, name: string) => void;
  onDeleteGallery: (id: string) => void;
  onDeleteSelected: (ids: string[]) => Promise<boolean>;
  /** Deletes the files themselves, from Studio or from Studio and Oxen. */
  onDeleteFiles: (ids: string[], scope: DeleteScope) => Promise<boolean>;
  onPlaceSelected: (input: GalleryPlace) => Promise<boolean>;
  slotChoices: SlotChoice[];
  onAddToSlot: (slotId: string, items: SlotAddItem[]) => Promise<SlotAddNotice>;
  onCreateSlot: (name: string, items: SlotAddItem[]) => Promise<SlotAddNotice>;
  /** Null until collections are ready: the list then stays exactly as it was before them. */
  collections?: CollectionControls | null;
  /** Opens a collection from the grouped list. */
  onOpenCollection?: (id: string) => void;
  /** The collection this gallery was opened from. Back returns there; Galleries goes to the list. */
  collectionName?: string | null;
  onList?: () => void;
};

export function GalleryBrowser(props: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmSelected, setConfirmSelected] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [destination, setDestination] = useState("");
  const [newName, setNewName] = useState("");
  const [fitId, setFitId] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [dropHot, setDropHot] = useState(false);
  const [importTarget, setImportTarget] = useState("");
  const [importName, setImportName] = useState("");
  const [find, setFind] = useState("");
  const [imageFind, setImageFind] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const dropDepth = useRef(0);
  const browserRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<HTMLDivElement>(null);
  const reorder = useTileReorder({
    items: props.items,
    onReorder: props.onReorder,
    onDragChange: props.onTileDrag,
  });

  useEffect(() => {
    setSelected([]);
    setConfirmSelected(false);
    setFitId(null);
    setPlaying(null);
    setImageFind("");
    setNoteOpen(false);
    setNoteDraft("");
  }, [props.galleryId]);

  // The path sticks at the top of the open gallery. Its height lets the selection bar stick just under it.
  useLayoutEffect(() => {
    const path = pathRef.current;
    const scroller = browserRef.current;
    if (!path || !scroller) return;
    const apply = () => {
      scroller.style.setProperty("--gallery-path-h", `${path.offsetHeight}px`);
    };
    apply();
    const watch = new ResizeObserver(apply);
    watch.observe(path);
    return () => {
      watch.disconnect();
      scroller.style.removeProperty("--gallery-path-h");
    };
  }, [props.detail, props.collectionName]);

  const listed = useMemo(
    () => props.summaries.filter((gallery) => galleryListMatch(gallery, find)),
    [find, props.summaries],
  );

  if (!props.detail) {
    const collections = props.collections ?? null;
    const knownImport = props.summaries.some((gallery) => gallery.id === importTarget);
    const creatingImport = !knownImport;
    const importValue = knownImport ? importTarget : importTarget === GALLERY_IMPORT_NEW ? GALLERY_IMPORT_NEW : "";
    const card = (gallery: GallerySummary) => (
      <GalleryCard
        key={gallery.id}
        gallery={gallery}
        collections={collections}
        onOpen={props.onOpen}
        onRename={props.onRenameGallery}
        onDelete={props.onDeleteGallery}
      />
    );
    const filtering = find.trim().length > 0;
    return (
      <div className="gallery-browser" aria-label="Galleries">
        {props.status ? <p className="gallery-status">{props.status}</p> : null}
        <div className="gallery-list-import">
          <GalleryPickMenu
            label="Gallery to import into"
            emptyLabel="Choose a gallery"
            value={importValue}
            pinned={[{ value: GALLERY_IMPORT_NEW, name: "New gallery" }]}
            options={props.summaries.map((gallery) => ({
              value: gallery.id,
              name: gallery.name,
              detail:
                gallery.count == null
                  ? undefined
                  : `${gallery.count} ${gallery.count === 1 ? "item" : "items"}`,
            }))}
            onChange={setImportTarget}
          />
          {creatingImport ? (
            <input
              className="field gallery-import-name"
              value={importName}
              placeholder="Gallery name"
              aria-label="New gallery name"
              onChange={(event) => setImportName(event.target.value)}
            />
          ) : null}
          <GalleryImportControl
            accept={props.accept}
            adding={props.adding}
            disabled={props.adding}
            title={props.dropLabel || "Images, video, and audio"}
            onPick={(files) => props.onImportInto?.(knownImport ? importTarget : importValue, files, importName)}
          />
        </div>
        {props.loading && props.summaries.length === 0 ? (
          <div className="history-empty">
            <Loader size="md" label="Loading galleries" />
          </div>
        ) : (
          <>
            {props.summaries.length > 0 ? (
              <input
                type="search"
                className="field gallery-find"
                value={find}
                placeholder="Find a gallery"
                aria-label="Find a gallery"
                onChange={(event) => setFind(event.target.value)}
              />
            ) : null}
            {filtering && listed.length === 0 ? (
              <div className="history-empty">No galleries match that.</div>
            ) : (
              <>
                {collections ? (
                  <CollectionSections
                    controls={collections}
                    summaries={listed}
                    renderCard={card}
                    onOpen={props.onOpenCollection}
                  />
                ) : listed.length === 0 ? (
                  props.status ? null : (
                    <div className="history-empty">No galleries yet. Import files to start one, or create one and pick library tiles.</div>
                  )
                ) : (
                  <div className="gallery-card-list">{listed.map(card)}</div>
                )}
              </>
            )}
          </>
        )}
      </div>
    );
  }

  const canSave = Boolean(props.name.trim()) && !props.saving;
  const selectedItems = props.items.filter((item) => selected.includes(item.id));
  // A file still uploading has no stored copy to delete yet.
  const deletable = selectedItems.filter((item) => item.key);
  const allSelected = props.items.length > 0 && selectedItems.length === props.items.length;
  const viewSlides = gallerySwipeSlides(props.items);
  const fit = viewSlides.find((slide) => slide.id === fitId) ?? null;
  const others = props.summaries.filter((gallery) => gallery.id !== props.galleryId);
  const canPlace =
    selectedItems.length > 0 &&
    !props.saving &&
    (destination === "new" ? Boolean(newName.trim()) : Boolean(destination));

  function openSlide(item: GalleryDraftItem, play = false) {
    setPlaying(null);
    // Opening a tile shows the still. Play is the press that starts the clip.
    if (!play || item.kind !== "video") {
      setFitId(item.id);
      return;
    }
    flushSync(() => setFitId(item.id));
    const video = document.querySelector(".fullsize-backdrop video");
    if (video instanceof HTMLVideoElement) void video.play().catch(() => {});
  }

  function toggle(id: string) {
    setConfirmSelected(false);
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function clearSelected() {
    setConfirmSelected(false);
    setSelected([]);
  }

  function toggleAll() {
    setConfirmSelected(false);
    setSelected(allSelected ? [] : props.items.map((item) => item.id));
  }

  async function place(mode: "copy" | "move") {
    if (!canPlace) return;
    const ok = await props.onPlaceSelected({
      ids: selectedItems.map((item) => item.id),
      mode,
      targetId: destination === "new" ? null : destination,
      newName,
    });
    if (!ok) return;
    setSelected([]);
    setDestination("");
    setNewName("");
  }

  function offeredDrop(event: DragEvent) {
    const types = event.dataTransfer.types;
    return fileDragOffered(types) || historyDragOffered(types);
  }

  function onDragEnter(event: DragEvent) {
    if (!offeredDrop(event)) return;
    event.preventDefault();
    dropDepth.current += 1;
    setDropHot(true);
  }

  function onDragOver(event: DragEvent) {
    if (!offeredDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(event: DragEvent) {
    if (!offeredDrop(event)) return;
    dropDepth.current -= 1;
    if (dropDepth.current <= 0) {
      dropDepth.current = 0;
      setDropHot(false);
    }
  }

  function onDrop(event: DragEvent) {
    if (!offeredDrop(event)) return;
    event.preventDefault();
    dropDepth.current = 0;
    setDropHot(false);
    if (fileDragOffered(event.dataTransfer.types)) {
      props.onAddFiles(event.dataTransfer.files);
      return;
    }
    const ids = readHistoryDrag(event.dataTransfer);
    if (ids.length > 0) props.onDropHistory(ids);
  }

  return (
    <div
      ref={browserRef}
      className={`gallery-browser${dropHot ? " is-drop-hot" : ""}`}
      aria-label="Gallery"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div ref={pathRef} className={`gallery-manage-head${props.collectionName ? " has-trail" : ""}`}>
        <button
          type="button"
          className="ghost-btn"
          onClick={props.collectionName && props.onList ? props.onList : props.onBack}
        >
          Galleries
        </button>
        {props.collectionName ? (
          <>
            <span className="gallery-trail-sep" aria-hidden="true">
              /
            </span>
            <button
              type="button"
              className="ghost-btn gallery-trail"
              aria-label={`Back to ${props.collectionName}`}
              onClick={props.onBack}
            >
              {props.collectionName}
            </button>
            <span className="gallery-trail-sep" aria-hidden="true">
              /
            </span>
          </>
        ) : null}
        <input
          className="field gallery-name"
          value={props.name}
          placeholder="Gallery name"
          aria-label="Gallery name"
          onChange={(event) => props.onNameChange(event.target.value)}
        />
      </div>
      <label className="gallery-caption-row">
        <input
          className="field gallery-caption"
          value={props.caption ?? ""}
          placeholder="Caption"
          aria-label="Gallery caption"
          onChange={(event) => props.onCaptionChange?.(event.target.value)}
        />
        <span className="gallery-field-hint">Up to 500 characters. For people, not the model.</span>
      </label>
      <GalleryMentionFields
        handle={props.handle}
        take={props.take}
        onHandleChange={props.onHandleChange}
        onTakeChange={props.onTakeChange}
      />
      <div className="gallery-manage-actions">
        <GalleryImportControl
          accept={props.accept}
          adding={props.adding}
          disabled={props.adding}
          title={props.dropLabel || "Images, video, and audio"}
          onPick={(files) => props.onAddFiles(files)}
        />
        <button type="button" className="ghost-btn" disabled={!canSave} onClick={props.onSave}>
          {props.saving && !deleting ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          disabled={props.items.length === 0}
          onClick={() => props.onAttach()}
        >
          Attach all
        </button>
        <button type="button" className="ghost-btn" disabled={props.items.length === 0} onClick={toggleAll}>
          {allSelected ? "Clear" : "Select all"}
        </button>
        {confirmDelete ? (
          <button
            type="button"
            className="ghost-btn gallery-delete"
            onClick={() => {
              setConfirmDelete(false);
              props.onDelete();
            }}
          >
            Delete this gallery
          </button>
        ) : (
          <button
            type="button"
            className="ghost-btn"
            title="Deletes this gallery. Its files stay in the library."
            onClick={() => setConfirmDelete(true)}
          >
            Delete gallery
          </button>
        )}
      </div>
      {selectedItems.length > 0 ? (
        <div className="gallery-bulk">
          <span className="gallery-bulk-count">
            {selectedItems.length} selected
          </span>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => props.onAttach(selectedItems)}
          >
            Attach
          </button>
          <button type="button" className="ghost-btn" title="Clear the selection" onClick={clearSelected}>
            Clear
          </button>
          <SlotAddActions
            items={deletable}
            label={deletable.length === 1 ? "Add to slot" : `Add ${deletable.length} to slot`}
            slots={props.slotChoices}
            onAdd={props.onAddToSlot}
            onCreate={props.onCreateSlot}
            placement="below"
            buttonClassName="ghost-btn"
          />
          {confirmSelected ? (
            <button
              type="button"
              className="ghost-btn gallery-delete"
              disabled={props.saving}
              onClick={() => {
                const ids = selectedItems.map((item) => item.id);
                setConfirmSelected(false);
                void props.onDeleteSelected(ids).then((ok) => {
                  if (ok) setSelected([]);
                });
              }}
            >
              Remove {selectedItems.length} {selectedItems.length === 1 ? "item" : "items"} from gallery
            </button>
          ) : (
            <button
              type="button"
              className="ghost-btn"
              title="Takes the selection out of this gallery. The files stay in the library."
              onClick={() => setConfirmSelected(true)}
            >
              Remove from gallery
            </button>
          )}
          <DeleteMenu
            count={deletable.length}
            elsewhere={elsewhereLabel(deletable)}
            disabled={props.saving || deletable.length === 0}
            label="Delete the selected files"
            onChoose={(scope) => {
              const ids = deletable.map((item) => item.id);
              setConfirmSelected(false);
              setDeleting(true);
              void props
                .onDeleteFiles(ids, scope)
                .then((ok) => {
                  if (ok) setSelected((current) => current.filter((id) => !ids.includes(id)));
                })
                .finally(() => setDeleting(false));
            }}
          >
            {deleting ? "Deleting…" : "Delete"}
          </DeleteMenu>
          <GalleryPickMenu
            label="Destination gallery"
            emptyLabel="Choose a gallery"
            value={destination}
            options={others.map((gallery) => ({ value: gallery.id, name: gallery.name }))}
            pinned={[{ value: "new", name: "New gallery" }]}
            onChange={setDestination}
          />
          {destination === "new" ? (
            <input
              className="field"
              value={newName}
              placeholder="New gallery name"
              aria-label="New gallery name"
              onChange={(event) => setNewName(event.target.value)}
            />
          ) : null}
          <button type="button" className="ghost-btn" disabled={!canPlace} onClick={() => void place("copy")}>
            Copy
          </button>
          <button type="button" className="ghost-btn" disabled={!canPlace} onClick={() => void place("move")}>
            Move
          </button>
          {noteOpen ? (
            <form
              className="gallery-bulk-note"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                props.onSetNote?.(
                  selectedItems.map((item) => item.id),
                  noteDraft,
                );
                setNoteOpen(false);
                setNoteDraft("");
              }}
            >
              <input
                className="field"
                value={noteDraft}
                placeholder="Note"
                aria-label="Note for the selection"
                autoFocus
                onChange={(event) => setNoteDraft(event.target.value)}
              />
              <button type="submit" className="ghost-btn">
                Apply
              </button>
            </form>
          ) : (
            <button type="button" className="ghost-btn" onClick={() => setNoteOpen(true)}>
              Set note
            </button>
          )}
        </div>
      ) : null}
      {props.skipped.length > 0 ? <p className="gallery-skipped">Skipped {props.skipped.join(", ")}</p> : null}
      {props.status ? <p className="gallery-status">{props.status}</p> : null}
      <p className="gallery-drop-hint">Images, video, and audio sort into their own groups.</p>
      {props.items.length === 0 ? (
        <div className="history-empty">This gallery is empty.</div>
      ) : (
        <div className="gallery-manage-set" {...reorder.set}>
        <label className="gallery-image-find-row">
          <input
            type="search"
            className="field gallery-image-find"
            value={imageFind}
            placeholder="Filter images"
            aria-label="Filter images"
            onChange={(event) => setImageFind(event.target.value)}
          />
          <span className="gallery-field-hint">A note is up to 280 characters, separate from the label. It is not sent to the model.</span>
        </label>
        <GallerySections
          items={props.items}
          gridClassName="gallery-manage-grid"
          matches={(item) => galleryImageMatch(item, props.caption, imageFind)}
          renderItem={(item, index) => {
            const attached = itemAttached(item, props.attachedKeys);
            const drag = reorder.tile(index, item);
            return (
            <div
              key={item.id}
              className={`gallery-manage-tile${selected.includes(item.id) ? " is-selected" : ""}${drag.dragging ? " is-dragging" : ""}${drag.side ? ` is-drop-${drag.side}` : ""}`}
              {...drag.handlers}
            >
              <div className="gallery-manage-frame">
              {(item.kind === "image" || item.kind === "video") && item.url ? (
                <button
                  type="button"
                  className="gallery-tile-hit"
                  draggable
                  aria-label={`Open ${item.name}`}
                  onClick={() => openSlide(item)}
                >
                  <GalleryThumb kind={item.kind} name={item.name} preview={item.preview} slot="tile" />
                </button>
              ) : (
                <GalleryThumb kind={item.kind} name={item.name} preview={item.preview} slot="tile" />
              )}
              {item.note ? (
                <span className="gallery-note-mark" title={item.note} aria-label="Has a note" />
              ) : null}
              <label className="gallery-select">
                <input
                  type="checkbox"
                  checked={selected.includes(item.id)}
                  aria-label={`Select ${item.name}`}
                  onChange={() => toggle(item.id)}
                />
              </label>
              <button
                type="button"
                className="gallery-remove"
                aria-label={`Remove ${item.name}`}
                onClick={() => props.onRemove(index)}
              >
                ×
              </button>
              <div className="gallery-tile-actions">
                {item.kind === "image" || item.kind === "video" ? (
                  <GalleryRoleSelect
                    name={item.name}
                    role={item.role}
                    onChange={(role) => props.onRoleChange(index, role)}
                  />
                ) : null}
                {item.kind === "video" && item.url ? (
                  <button
                    type="button"
                    className="gallery-attach-one gallery-play"
                    aria-label={`Play ${item.name}`}
                    title="Play"
                    onClick={() => openSlide(item, true)}
                  >
                    <PlayIcon />
                  </button>
                ) : null}
                {item.kind === "audio" && item.url ? (
                  <button
                    type="button"
                    className="gallery-attach-one gallery-play"
                    aria-label={`Play ${item.name}`}
                    title="Play"
                    onClick={() => {
                      setFitId(null);
                      setPlaying({ id: item.id, src: item.url, name: item.name });
                    }}
                  >
                    <PlayIcon />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`gallery-attach-one${attached ? " is-attached" : ""}`}
                  aria-label={`${attached ? "Attached" : "Attach"} ${item.name}`}
                  title={attached ? "Attached" : "Attach"}
                  onClick={() => props.onAttach([item])}
                >
                  {attached ? <AttachedIcon /> : <AttachIcon />}
                </button>
                {index > 0 && item.kind === "image" ? (
                  <button
                    type="button"
                    className="gallery-feature"
                    aria-label={`Feature ${item.name}`}
                    title="Feature"
                    onClick={() => props.onFeature(index)}
                  >
                    <FeatureIcon />
                  </button>
                ) : null}
              </div>
              </div>
              <input
                className="field gallery-item-label"
                value={item.label ?? ""}
                placeholder="Label"
                aria-label={`Label for ${item.name}`}
                spellCheck={false}
                onChange={(event) =>
                  props.onLabelChange(index, event.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 24))
                }
              />
              <input
                className="field gallery-item-note"
                value={item.note ?? ""}
                placeholder="Note"
                aria-label={`Note for ${item.name}`}
                onChange={(event) => props.onNoteChange?.(index, event.target.value)}
              />
            </div>
            );
          }}
        />
        {imageFind.trim() && !props.items.some((item) => galleryImageMatch(item, props.caption, imageFind)) ? (
          <div className="history-empty">No images match that.</div>
        ) : null}
        </div>
      )}
      {fit ? (
        <FullSizeMedia
          src={fit.src}
          alt={fit.alt}
          slides={viewSlides}
          mediaType={fit.mediaType}
          autoPlay={false}
          activeId={fit.id}
          onSlide={setFitId}
          onClose={() => setFitId(null)}
        />
      ) : null}
      {playing ? (
        <GalleryAudioPop src={playing.src} name={playing.name} autoPlay onClose={() => setPlaying(null)} />
      ) : null}
    </div>
  );
}

function GalleryImportControl({
  accept,
  adding,
  disabled,
  title,
  onPick,
}: {
  accept: string;
  adding: boolean;
  disabled?: boolean;
  title?: string;
  onPick: (files: File[]) => void;
}) {
  return (
    <label className={`ghost-btn gallery-import${disabled ? " is-disabled" : ""}`} title={title}>
      {adding ? "Importing…" : "Import"}
      <input
        type="file"
        accept={accept}
        multiple
        disabled={Boolean(disabled) || adding}
        aria-label="Import"
        onChange={(event) => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          event.target.value = "";
          if (files.length > 0) onPick(files);
        }}
      />
    </label>
  );
}

/** A card's place inside an opened collection: its reorder drag, and Move up and Move down. */
export type GalleryCardTile = {
  drag: ReturnType<ReturnType<typeof useTileReorder<GallerySummary>>["tile"]>;
  order: MoveOrder;
};

export function GalleryCard({
  gallery,
  collections = null,
  tile,
  onOpen,
  onRename,
  onDelete,
}: {
  gallery: GallerySummary;
  collections?: CollectionControls | null;
  /** Inside an opened collection the card drags into a new order instead of into a section. */
  tile?: GalleryCardTile;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(gallery.name);
  const [confirm, setConfirm] = useState(false);
  const previews = gallery.previews ?? [];
  const count = gallery.count ?? previews.length;
  const featured = count > 4;

  const filing = Boolean(collections) && !editing;
  const tileClass = tile
    ? ` collection-tile${tile.drag.dragging ? " is-dragging" : ""}${tile.drag.side ? ` is-drop-${tile.drag.side}` : ""}`
    : "";

  return (
    <div
      className={`gallery-card${tileClass}`}
      draggable={filing || undefined}
      onDragStart={
        filing
          ? (event) => {
              // Its own drag type: the prompt, an open gallery, and library drops ignore it.
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(GALLERY_CARD_DRAG_TYPE, gallery.id);
            }
          : undefined
      }
      {...(tile ? tile.drag.handlers : {})}
    >
      <button type="button" className="gallery-card-open" onClick={() => onOpen(gallery.id)}>
        <span className={`gallery-card-mosaic${featured ? " is-featured" : ""}`}>
          {previews.length === 0 ? (
            <span className="gallery-card-thumb">
              <span className="gallery-audio">Empty</span>
            </span>
          ) : (
            previews.map((item, index) => (
              <span key={`${gallery.id}-${index}`} className="gallery-card-thumb">
                {item.thumbUrl || (item.kind === "video" && item.mediaUrl) ? (
                  <GalleryThumb
                    kind={item.kind}
                    name={item.name}
                    preview={item.thumbUrl || item.mediaUrl || ""}
                    slot={featured && index === 0 ? "cover" : "strip"}
                  />
                ) : (
                  <span className="gallery-audio">
                    {item.kind === "video" ? "Video" : item.kind === "audio" ? "Audio" : "Image"}
                  </span>
                )}
              </span>
            ))
          )}
        </span>
      </button>
      <div className="gallery-card-meta">
        {editing ? (
          <form
            className="gallery-card-editor"
            onSubmit={(event) => {
              event.preventDefault();
              const name = draft.trim();
              if (!name || name === gallery.name) {
                setEditing(false);
                return;
              }
              onRename(gallery.id, name);
              setEditing(false);
            }}
          >
            <input
              className="field"
              value={draft}
              aria-label="Gallery name"
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                setDraft(gallery.name);
                setEditing(false);
              }}
            />
            <button type="submit" className="prompt-action" disabled={!draft.trim()}>
              Save changes
            </button>
          </form>
        ) : (
          <>
            <span className="gallery-card-title">
              <button type="button" className="gallery-card-name" onClick={() => onOpen(gallery.id)}>
                {gallery.name}
              </button>
              {gallery.caption ? <span className="gallery-card-caption">{gallery.caption}</span> : null}
            </span>
            <span className="gallery-card-count">
              {count} {count === 1 ? "item" : "items"}
            </span>
            <span className="gallery-card-tools">
              <button
                type="button"
                className="saved-prompt-edit"
                aria-label={`Edit ${gallery.name}`}
                onClick={() => {
                  setDraft(gallery.name);
                  setEditing(true);
                  setConfirm(false);
                }}
              >
                <PencilIcon />
                Edit
              </button>
              {collections ? <MoveToCollection gallery={gallery} controls={collections} order={tile?.order} /> : null}
              {confirm ? (
                <button
                  type="button"
                  className="saved-prompt-edit gallery-delete"
                  onClick={() => onDelete(gallery.id)}
                >
                  Delete {gallery.name}
                </button>
              ) : (
                <button
                  type="button"
                  className="saved-prompt-edit"
                  aria-label={`Delete ${gallery.name}`}
                  onClick={() => setConfirm(true)}
                >
                  <TrashIcon />
                  Delete
                </button>
              )}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

type Playing = {
  id: string;
  src: string;
  name: string;
};

/** The small audio player an open gallery shows. */
export function GalleryAudioPop({
  src,
  name,
  onClose,
  autoPlay = false,
}: {
  src: string;
  name: string;
  onClose: () => void;
  /** True when Play opened this player. A selected file stays paused. */
  autoPlay?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onPointer(event: PointerEvent) {
      if (!ref.current?.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  return createPortal(
    <div className="gallery-audio-pop" ref={ref} role="dialog" aria-label={name}>
      <audio key={src} src={src} controls preload="metadata" autoPlay={autoPlay} />
      <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
        ×
      </button>
    </div>,
    document.body,
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M9.2 3.1 12.9 6.8M3 13l.8-3.1L11.4 2.3a1.1 1.1 0 0 1 1.6 0l.7.7a1.1 1.1 0 0 1 0 1.6L5.1 12.2 3 13z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M3.2 4.4h9.6M6.2 4.4V3h3.6v1.4M4.6 4.4l.5 8.4h5.8l.5-8.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 3.2v9.6L13 8 5 3.2z" fill="currentColor" />
    </svg>
  );
}

function itemAttached(item: GalleryDraftItem, keys: ReadonlySet<string> | undefined): boolean {
  if (!keys) return false;
  if (item.key && keys.has(item.key)) return true;
  return Boolean(item.url && keys.has(item.url));
}

function AttachIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M6.2 8.6 9.4 5.4a2.1 2.1 0 0 1 3 3L8.2 12.6a3.2 3.2 0 0 1-4.5-4.5l4.4-4.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AttachedIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M3.4 8.2 6.5 11.3 12.6 4.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FeatureIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 2.4 9.5 6h3.7L10.6 8.3l1.2 3.6L8 9.6 4.2 11.9l1.2-3.6L2.8 6H6.5L8 2.4z"
        fill="currentColor"
      />
    </svg>
  );
}
