import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import type { MediaRole } from "../../worker/schema";
import {
  coverGeneration,
  groupGenerationBatches,
  isActiveGeneration,
  isUnfinishedGeneration,
  type GenerationBatch,
} from "../lib/batches";
import type { GallerySummary, Generation, LibraryMediaFilter, LibraryModelFacet, ProjectSummary } from "../lib/api";
import {
  completedMedia,
  downloadAllMedia,
  downloadFilename,
  downloadMedia,
  tilePreviewUrl,
} from "../lib/download";
import {
  galleryExpandTransition,
  versionsBesidePreview,
  type GalleryExpandAction,
  type GalleryExpandState,
} from "../lib/gallery-expand";
import { historyNeighbor, historyStageOrder } from "../lib/history-stage-nav";
import type { GalleryDraftItem } from "../lib/gallery-draft";
import {
  historyItemForGallery,
  historyItemsForGallery,
  historyKeySelected,
  type HistoryGalleryItem,
  type HistoryGalleryNotice,
} from "../lib/gallery-history";
import { writeHistoryDrag } from "../lib/history-drag";
import { groupBatchesByDay } from "../lib/library-days";
import type { DeleteScope } from "../lib/media-delete";
import { prunePicked, selectionInsideGroup, tileTick, togglePicked } from "../lib/media-selection";
import type { SlotAddItem, SlotAddNotice, SlotChoice } from "../lib/slot-add";
import { runModes } from "../lib/mode-icons";
import { suggestTags } from "../lib/tags";
import type { CollectionViewControls } from "../lib/use-collection-view";
import type { CollectionControls } from "../lib/use-collections";
import { CollectionView } from "./CollectionView";
import { CopyPrompt } from "./CopyPrompt";
import { CreateGalleryPalette } from "./CreateGalleryPalette";
import { GalleryBrowser, type GalleryPlace } from "./GalleryBrowser";
import { DownloadButton } from "./DownloadButton";
import { DeleteMenu, TrashIcon } from "./DeleteMenu";
import { HistoryGalleryActions } from "./HistoryGalleryActions";
import { HistoryGroupBar } from "./HistoryGroupBar";
import { ProjectAssignMenu } from "./ProjectAssignMenu";
import { addToProjectLabel } from "../lib/project-assign";
import { SlotAddActions } from "./SlotAddActions";
import { ExpandCorners, FullSizeMedia, type FitSlide } from "./FullSizeMedia";
import { Loader } from "./Loader";
import { PanelPlaceSwitch } from "./PanelPlace";
import { ModelName } from "./ModeIcon";
import { jobModelLabel } from "../lib/project-jobs";
import { elsewhereLabel, generationProviderText, providerDisplayLabel } from "../lib/providers";
import { videoImagePoster } from "../lib/video-still";
import { togglePlayback } from "../lib/enlarged-video";
import { EnlargedVideo, VideoPlayMark } from "./EnlargedVideo";
import { StagedStill } from "./StagedStill";
import { VideoTileStill } from "./VideoTileStill";

function tileSrc(item: Generation, allowFull = false): string | null {
  return tilePreviewUrl(item) || (allowFull ? item.resultUrl : null);
}

function TileFace({ item, allowFull = false }: { item: Generation; allowFull?: boolean }) {
  const src = tileSrc(item, allowFull);
  if (src && item.mediaType === "image") {
    return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />;
  }
  if (
    item.mediaType === "video" &&
    (videoImagePoster(item.thumbUrl, item.lastFrameUrl) || item.resultUrl)
  ) {
    return (
      <>
        <VideoTileStill
          mediaType={item.mediaType}
          thumbUrl={item.thumbUrl}
          lastFrameUrl={item.lastFrameUrl}
          resultUrl={item.resultUrl}
        />
        <VideoPlayMark />
      </>
    );
  }
  if (item.mediaType === "audio") {
    return <span className="audio-mark">Audio</span>;
  }
  if (isActiveGeneration(item) && !src) {
    return <Loader size="sm" />;
  }
  if (item.mediaType === "video") {
    return (
      <>
        <span>VID</span>
        <VideoPlayMark />
      </>
    );
  }
  return <span>IMG</span>;
}

function PreviewFace({
  item,
  videoRef,
}: {
  item: Generation;
  videoRef?: Ref<HTMLVideoElement>;
}) {
  if (item.mediaType === "audio" && item.resultUrl) {
    return <audio className="library-audio" src={item.resultUrl} controls preload="metadata" />;
  }
  if (item.mediaType === "image" && item.resultUrl) {
    return <StagedStill key={item.id} thumb={item.thumbUrl} full={item.resultUrl} alt="" />;
  }
  if (item.mediaType === "video" && item.resultUrl) {
    return (
      <EnlargedVideo
        key={item.id}
        src={item.resultUrl}
        thumbUrl={item.thumbUrl}
        lastFrameUrl={item.lastFrameUrl}
        videoRef={videoRef}
      />
    );
  }
  return <TileFace item={item} allowFull />;
}

/** On a phone a tap opens the full-screen peek, and only a set of several opens in the grid. */
function phoneLayout(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 860px)").matches;
}

/**
 * The box the Library grid scrolls in, so the load-ahead margin is measured against it.
 * Null (the screen) when no box is scrolling yet, as on a short list or a phone that scrolls the page.
 */
function scrollParent(node: Element): Element | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = window.getComputedStyle(el).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

/**
 * The small image blurred behind the stage (#115): the thumbnail, or a video's still.
 * Never the full file, so opening a set does not download it twice.
 */
function stageFillUrl(item: Generation): string | null {
  if (item.mediaType === "image") return item.thumbUrl || null;
  if (item.mediaType === "video") return videoImagePoster(item.thumbUrl, item.lastFrameUrl);
  return null;
}

function canOpenFit(item: Generation | null | undefined): boolean {
  return Boolean(
    item &&
      (item.mediaType === "image" || item.mediaType === "video") &&
      item.status === "succeeded" &&
      item.resultUrl,
  );
}

function fitSlides(items: Generation[]): FitSlide[] {
  return items.flatMap((item) => {
    if (!canOpenFit(item) || !item.resultUrl) return [];
    if (item.mediaType !== "image" && item.mediaType !== "video") return [];
    return [
      {
        id: item.id,
        src: item.resultUrl,
        alt: item.prompt || "Library item",
        mediaType: item.mediaType,
        poster: item.thumbUrl || item.lastFrameUrl || null,
      },
    ];
  });
}

function ExpandPrompt({
  prompt,
  written,
  model,
  mode,
  providerText,
}: {
  prompt: string;
  written?: string | null;
  model: string;
  mode: string;
  /** "VideoRouter · atlascloud · $1.02 charged" (#92). Null keeps the row as it was. */
  providerText?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const modelName = model.trim();
  const wrote = written?.trim() ?? "";
  const sent = prompt.trim();
  const hasPrompt = wrote.length > 0 || sent.length > 0;
  const showSent = wrote.length > 0 && sent.length > 0 && wrote !== sent;
  if (!hasPrompt && !modelName) return null;
  return (
    <div className="history-prompt">
      <div className="history-prompt-row">
        {hasPrompt ? (
          <button
            type="button"
            className="history-prompt-toggle"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Hide prompt" : "Prompt"}
          </button>
        ) : null}
        {modelName ? (
          <span className="pill history-model-pill" title={modelName} data-model={modelName}>
            <ModelName name={modelName} modes={runModes(mode)} />
          </span>
        ) : null}
        {providerText ? <small className="history-provider">{providerText}</small> : null}
      </div>
      {hasPrompt ? (
        <div className={`history-prompt-panel${open ? " is-open" : ""}`}>
          <div className="history-prompt-panel-inner">
            <CopyPrompt prompt={wrote || sent} className="history-prompt-quote" />
            {showSent ? (
              <>
                <p className="history-prompt-sent">Sent</p>
                <CopyPrompt prompt={sent} className="history-prompt-quote" />
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const CLOSED_EXPAND: GalleryExpandState = {
  expandedId: null,
  previewId: null,
  fitOpen: false,
};

const MEDIA_FILTERS: { id: LibraryMediaFilter; label: string }[] = [
  { id: "", label: "All" },
  { id: "image", label: "Images" },
  { id: "video", label: "Videos" },
  { id: "audio", label: "Audio" },
];

function mediaFilterLabel(media: LibraryMediaFilter): string {
  return MEDIA_FILTERS.find((item) => item.id === media)?.label.toLowerCase() ?? "media";
}

function emptyLibraryMessage(
  appliedTag: string,
  media: LibraryMediaFilter,
  loadError?: string | null,
  provider?: string,
  model?: string,
): string {
  if (loadError) return loadError;
  const kind = media ? mediaFilterLabel(media) : "";
  const facet = Boolean(provider || model);
  if (appliedTag.trim() && kind) return `No ${kind} with that tag.`;
  if (appliedTag.trim()) return "No media with that tag.";
  if (kind && facet) return `No ${kind} for that filter.`;
  if (facet) return "Nothing matches that filter.";
  if (kind) return `No ${kind} yet.`;
  return "No generations yet. Write a prompt and hit Generate — jobs run through Oxen's async queue.";
}

function withCurrentOption(options: { value: string; label: string }[], current: string): { value: string; label: string }[] {
  if (!current || options.some((option) => option.value === current)) return options;
  return [{ value: current, label: current }, ...options];
}

/** Provider names from the user's own runs. Empty selection stays "All providers". */
function providerSelectOptions(ids: readonly string[], current: string): { value: string; label: string }[] {
  const values = !current || ids.includes(current) ? ids : [current, ...ids];
  return [...values]
    .map((id) => ({ value: id, label: providerDisplayLabel(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
}

/**
 * Model names from the user's own runs. With a provider selected, only that provider's models.
 * The same stored id is one option. Two ids that prettify the same way keep the id on the label.
 */
function modelSelectOptions(
  models: readonly LibraryModelFacet[],
  provider: string,
  current: string,
): { value: string; label: string }[] {
  const rows = models.filter((item) => !provider || item.provider === provider);
  const byId = new Map<string, string>();
  for (const item of rows) {
    if (!byId.has(item.id)) byId.set(item.id, jobModelLabel(item.id));
  }
  const counts = new Map<string, number>();
  for (const label of byId.values()) counts.set(label, (counts.get(label) ?? 0) + 1);
  const options = [...byId.entries()].map(([id, label]) => ({
    value: id,
    label: (counts.get(label) ?? 0) > 1 ? `${label} · ${id}` : label,
  }));
  options.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
  return withCurrentOption(options, current);
}

export function Sidebar({
  providerNames,
  generations,
  selectedId,
  loading,
  loadError,
  downloadingAll,
  tagInput,
  appliedTag,
  allTags,
  onTagInput,
  media = "",
  onMedia,
  providerFilter = "",
  onProviderFilter,
  modelFilter = "",
  onModelFilter,
  providerChoices = [],
  modelChoices = [],
  hasMore = false,
  loadingMore = false,
  loadMoreFailed = false,
  onLoadMore,
  onSelect,
  onClose,
  onDownloadAll,
  onDelete,
  attachedIds,
  attachedMediaKeys,
  onAttach,
  onClearFailed,
  clearingFailed = false,
  attachSupported,
  createGalleryOpen,
  galleryName,
  galleryCaption,
  galleryHandle,
  galleryTake,
  onGalleryNameChange,
  onGalleryCaptionChange,
  onGalleryHandleChange,
  onGalleryTakeChange,
  onGalleryLabelChange,
  onGalleryNoteChange,
  onGallerySetNote,
  galleryItems,
  gallerySaving,
  galleryAdding,
  galleryStatus,
  onGalleryAddFiles,
  onGalleryImportInto,
  onGalleryRemove,
  onCreateGallery,
  onCreateGalleryClose,
  onCreateGallerySave,
  onToggleHistory,
  onDropHistoryMedia,
  galleryAccept,
  galleryDropLabel,
  gallerySummaries,
  galleriesLoading = false,
  galleryId,
  onGalleryOpen,
  onManageGallerySave,
  onGalleryAttach,
  gallerySkipped,
  onGalleryRoleChange,
  onGalleryFeature,
  onGalleryReorder,
  onGalleryTileDrag,
  onGalleryDelete,
  onGalleryRename,
  onGalleryDeleteSelected,
  onGalleryDeleteFiles,
  onGalleryPlace,
  onHistoryAddToGallery,
  onHistoryCreateGallery,
  slotChoices,
  onAddToSlot,
  onCreateSlot,
  projects,
  onAssignProject,
  onCountRuns,
  collections = null,
  collectionView = null,
  onOpenCollection,
  onShowGalleryList,
  managingGallery,
  onManagingGallery,
  pane,
  onPaneChange,
  detail,
  attachedCount = 0,
  onBackToCreate,
  builderShown = false,
  onBuilderToggle,
}: {
  generations: Generation[];
  selectedId: string | null;
  loading?: boolean;
  loadError?: string | null;
  downloadingAll?: boolean;
  tagInput: string;
  appliedTag: string;
  allTags: string[];
  onTagInput: (value: string) => void;
  media?: LibraryMediaFilter;
  onMedia?: (value: LibraryMediaFilter) => void;
  /** Empty means every provider. Options are the providers already in this library. */
  providerFilter?: string;
  onProviderFilter?: (value: string) => void;
  /** Empty means every model. The value is a stored model id. */
  modelFilter?: string;
  onModelFilter?: (value: string) => void;
  providerChoices?: readonly string[];
  modelChoices?: readonly LibraryModelFacet[];
  /** More Library pages wait on the server; the grid asks for the next as its end comes near (#116). */
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreFailed?: boolean;
  onLoadMore?: () => void;
  onSelect: (id: string | null) => void;
  onClose?: () => void;
  onDownloadAll?: () => void;
  onDelete?: (ids: string[], scope: DeleteScope) => void;
  /** More than one provider key is saved, so Oxen runs are named too (#92). */
  providerNames?: boolean;
  attachedIds?: Set<string>;
  attachedMediaKeys?: ReadonlySet<string>;
  onAttach?: (item: Generation) => void;
  onClearFailed?: () => void;
  clearingFailed?: boolean;
  attachSupported?: (item: Generation) => boolean;
  createGalleryOpen: boolean;
  galleryName: string;
  galleryCaption: string;
  galleryHandle: string;
  galleryTake: number;
  onGalleryNameChange: (value: string) => void;
  onGalleryCaptionChange: (value: string) => void;
  onGalleryHandleChange: (value: string) => void;
  onGalleryTakeChange: (value: number) => void;
  onGalleryLabelChange: (index: number, label: string) => void;
  onGalleryNoteChange: (index: number, note: string) => void;
  onGallerySetNote: (ids: string[], note: string) => void;
  galleryItems: GalleryDraftItem[];
  gallerySaving: boolean;
  galleryAdding: boolean;
  galleryStatus: string | null;
  onGalleryAddFiles: (files: FileList | File[] | null) => void;
  onGalleryImportInto: (galleryId: string, files: FileList | File[] | null, name?: string) => void;
  onGalleryRemove: (index: number) => void;
  onCreateGallery: () => void;
  onCreateGalleryClose: () => void;
  onCreateGallerySave: () => void;
  onToggleHistory: (items: Generation[]) => void;
  onDropHistoryMedia: (ids: string[]) => void;
  galleryAccept: string;
  galleryDropLabel: string;
  gallerySummaries: GallerySummary[];
  galleriesLoading?: boolean;
  galleryId: string | null;
  onGalleryOpen: (id: string) => void;
  onManageGallerySave: () => void;
  onGalleryAttach: (items?: GalleryDraftItem[]) => void;
  gallerySkipped: string[];
  onGalleryRoleChange: (index: number, role: MediaRole) => void;
  onGalleryFeature: (index: number) => void;
  onGalleryReorder: (from: number, to: number) => void;
  onGalleryTileDrag: (dragging: boolean) => void;
  onGalleryDelete: (id?: string) => void;
  onGalleryRename: (id: string, name: string) => void;
  onGalleryDeleteSelected: (ids: string[]) => Promise<boolean>;
  onGalleryDeleteFiles: (ids: string[], scope: DeleteScope) => Promise<boolean>;
  onGalleryPlace: (input: GalleryPlace) => Promise<boolean>;
  onHistoryAddToGallery: (galleryId: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  onHistoryCreateGallery: (name: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  /** Slots usable right now, for Add to slot on the selection bars. */
  slotChoices: SlotChoice[];
  onAddToSlot: (slotId: string, items: SlotAddItem[]) => Promise<SlotAddNotice>;
  onCreateSlot: (name: string, items: SlotAddItem[]) => Promise<SlotAddNotice>;
  /** The active profile's projects, for Add to project on the selection bars (#104). */
  projects?: ProjectSummary[];
  /** Moves whole runs into a project, or out with null; resolves to the result line. */
  onAssignProject?: (ids: string[], projectId: string | null) => Promise<string>;
  /** Counts every output in the picked items' runs, so the menu can say a whole run moves. */
  onCountRuns?: (ids: string[]) => Promise<number | null>;
  /** Collection controls for the Galleries list; null until collections are ready. */
  collections?: CollectionControls | null;
  /** The collection open in the Galleries pane, also the way back from a gallery opened in it. */
  collectionView?: CollectionViewControls | null;
  onOpenCollection?: (id: string) => void;
  /** The plain Galleries list, with no collection open. */
  onShowGalleryList?: () => void;
  /** True while one gallery is open in the panel; false shows the list of galleries. */
  managingGallery: boolean;
  onManagingGallery: (value: boolean) => void;
  pane: "history" | "galleries";
  onPaneChange: (pane: "history" | "galleries") => void;
  /** The Library page's detail panel: the selected item, or a line asking for one. */
  detail?: ReactNode;
  /** How many files are on the generation, so Attach on the page visibly lands somewhere. */
  attachedCount?: number;
  /** Back to Create with the composer as it is; it does not start new. */
  onBackToCreate?: () => void;
  /** Desktop: the builder shown beside the page (#117). It shows the attached files itself. */
  builderShown?: boolean;
  onBuilderToggle?: () => void;
}) {
  const pagingKey = `${appliedTag}\0${media}\0${providerFilter}\0${modelFilter}`;
  const galleriesPage = pane === "galleries";
  /** Create gallery picks from past work, so the Galleries page shows that grid while it is open (#117). */
  const galleriesOpen = galleriesPage && !createGalleryOpen;
  const [expandKey, setExpandKey] = useState(pagingKey);
  const [expand, setExpand] = useState<GalleryExpandState>(CLOSED_EXPAND);
  const expandRef = useRef(expand);
  const expandKeyRef = useRef(pagingKey);
  const expandedTileRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const previews = useMemo(() => suggestTags(allTags, tagInput), [allTags, tagInput]);
  const batches = useMemo(() => groupGenerationBatches(generations), [generations]);
  const days = useMemo(() => groupBatchesByDay(batches), [batches]);
  const readyAll = useMemo(() => completedMedia(generations), [generations]);
  const galleryKeySet = useMemo(() => new Set(galleryItems.map((item) => item.key)), [galleryItems]);
  const galleryDetail = galleriesOpen && managingGallery && Boolean(galleryId);
  const suppressHistoryClick = useRef(false);
  const pointerOrigin = useRef<{ x: number; y: number } | null>(null);
  const enlargedVideoRef = useRef<HTMLVideoElement | null>(null);
  const unfinishedCount = useMemo(
    () => generations.filter((item) => isUnfinishedGeneration(item)).length,
    [generations],
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const [downloadingPicked, setDownloadingPicked] = useState(false);
  /** The last tile clicked or ticked without Shift, where a Shift-click range starts. */
  const rangeAnchor = useRef<string | null>(null);
  const tileOrder = useMemo(() => days.flatMap((day) => day.batches.map((batch) => batch.id)), [days]);

  const expandForPage = expandKey === pagingKey ? expand : CLOSED_EXPAND;
  const expandVisible =
    !expandForPage.expandedId || batches.some((batch) => batch.id === expandForPage.expandedId)
      ? expandForPage
      : CLOSED_EXPAND;

  const moreRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(onLoadMore);
  useEffect(() => {
    loadMoreRef.current = onLoadMore;
  }, [onLoadMore]);
  const canLoadMore = hasMore && !loading && !loadingMore && !loadMoreFailed && !galleriesOpen;

  // The next page loads once the end of the grid is within about a screen of view (#116).
  useEffect(() => {
    const node = moreRef.current;
    if (!canLoadMore || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMoreRef.current?.();
      },
      { root: scrollParent(node), rootMargin: "0px 0px 100% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoadMore, generations.length]);

  useEffect(() => {
    if (!expandVisible.expandedId) return;
    expandedTileRef.current?.scrollIntoView({ block: "nearest" });
  }, [expandVisible.expandedId]);

  useEffect(() => {
    expandKeyRef.current = pagingKey;
    expandRef.current = CLOSED_EXPAND;
    setPicked([]);
    setBulkNote(null);
    historyRef.current?.scrollTo({ top: 0 });
  }, [pagingKey]);

  const loadedIds = useMemo(() => generations.map((item) => item.id), [generations]);
  /** Ticks for items still listed. A deleted item drops out without waiting for its tick to clear. */
  const livePicked = useMemo(() => prunePicked(picked, loadedIds), [picked, loadedIds]);
  const pickedItems = useMemo(
    () => generations.filter((item) => livePicked.includes(item.id)),
    [generations, livePicked],
  );
  const pickedReady = useMemo(() => completedMedia(pickedItems), [pickedItems]);
  const pickedDrafts = useMemo(() => historyItemsForGallery(pickedItems), [pickedItems]);
  const loadedSelected = loadedIds.length > 0 && loadedIds.every((id) => livePicked.includes(id));
  const openGroupIds = useMemo(
    () => batches.find((batch) => batch.id === expandVisible.expandedId)?.items.map((item) => item.id) ?? [],
    [batches, expandVisible.expandedId],
  );
  /** Ticks that all sit in the opened group are handled by that group's own bar. */
  const groupOwnsPicks = selectionInsideGroup(openGroupIds, livePicked);

  function toggleIds(ids: string[]) {
    setBulkNote(null);
    setPicked((current) => togglePicked(prunePicked(current, loadedIds), ids));
  }

  function clearPicked() {
    setBulkNote(null);
    setPicked([]);
  }

  function pickGroup(ids: string[], on: boolean) {
    setBulkNote(null);
    setPicked((current) => {
      const rest = prunePicked(current, loadedIds).filter((id) => !ids.includes(id));
      return on ? [...rest, ...ids] : rest;
    });
  }

  function toggleLoaded() {
    setBulkNote(null);
    setPicked(loadedSelected ? [] : loadedIds);
  }

  async function downloadPicked() {
    if (pickedReady.length === 0 || downloadingPicked) return;
    setDownloadingPicked(true);
    setBulkNote(null);
    try {
      await downloadAllMedia(pickedReady);
    } finally {
      setDownloadingPicked(false);
    }
  }

  function attachPicked() {
    if (!onAttach) return;
    let attached = 0;
    let skipped = 0;
    for (const item of pickedItems) {
      const ready = Boolean(historyItemForGallery(item));
      const allowed = ready && (attachSupported ? attachSupported(item) : true);
      if (!allowed) {
        skipped += 1;
        continue;
      }
      onAttach(item);
      attached += 1;
    }
    if (attached === 0) {
      setBulkNote(skipped > 0 ? "This model can't take the selected media." : "Nothing ready to attach.");
      return;
    }
    setBulkNote(skipped > 0 ? `Attached ${attached}. Skipped ${skipped}.` : `Attached ${attached}.`);
  }

  function deleteIds(ids: string[], scope: DeleteScope) {
    if (!onDelete || ids.length === 0) return;
    onDelete(ids, scope);
    setPicked((current) => current.filter((id) => !ids.includes(id)));
    setBulkNote(null);
  }

  function notePointer(event: { clientX: number; clientY: number }) {
    pointerOrigin.current = { x: event.clientX, y: event.clientY };
    suppressHistoryClick.current = false;
  }

  function dragMoved(event: { clientX: number; clientY: number }): boolean {
    const origin = pointerOrigin.current;
    if (!origin) return true;
    if (event.clientX === 0 && event.clientY === 0) return false;
    return Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 6;
  }

  function rememberHistoryDrag(event: DragEvent<HTMLElement>, items: Generation[]) {
    const ids = historyItemsForGallery(items).map((item) => item.id);
    if (ids.length === 0 || !dragMoved(event)) {
      event.preventDefault();
      suppressHistoryClick.current = false;
      return;
    }
    suppressHistoryClick.current = true;
    writeHistoryDrag(event.dataTransfer, ids);
  }

  function finishHistoryDrag() {
    window.setTimeout(() => {
      suppressHistoryClick.current = false;
    }, 0);
  }

  function historyClick(event: MouseEvent<HTMLElement>, run: () => void) {
    if (!suppressHistoryClick.current) {
      run();
      return;
    }
    event.preventDefault();
    suppressHistoryClick.current = false;
  }

  const commit = useCallback(
    (action: GalleryExpandAction) => {
      const base = expandKeyRef.current === pagingKey ? expandRef.current : CLOSED_EXPAND;
      const next = galleryExpandTransition(base, action);
      expandKeyRef.current = pagingKey;
      expandRef.current = next;
      setExpandKey(pagingKey);
      setExpand(next);
      if (next.peek !== undefined) onSelect(next.peek);
    },
    [pagingKey, onSelect],
  );

  const stageOrder = useMemo(() => historyStageOrder(batches), [batches]);
  const stageNeighbor = historyNeighbor(stageOrder, expandVisible.previewId);

  /** The previous or next output in the continuous history. Instant: the stage swaps, it does not slide. */
  const goStageNeighbor = useCallback(
    (delta: -1 | 1): boolean => {
      const currentId = expandRef.current.previewId;
      const neighbor = historyNeighbor(stageOrder, currentId);
      const target = delta < 0 ? neighbor.prev : neighbor.next;
      if (!target) return false;
      const item = batches.flatMap((batch) => batch.items).find((entry) => entry.id === target.itemId);
      const keepFit = expandRef.current.fitOpen && canOpenFit(item);
      commit({
        type: "step",
        batchId: target.batchId,
        openId: target.itemId,
        fitOpen: keepFit,
      });
      return true;
    },
    [stageOrder, batches, commit],
  );

  useEffect(() => {
    if (!expandVisible.expandedId || expandVisible.fitOpen) return;
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const keyTarget = event.target;
      if (
        keyTarget instanceof Element &&
        keyTarget.closest("input, textarea, select, [contenteditable='true'], .video-player-bar")
      ) {
        return;
      }
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      if (!goStageNeighbor(delta)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandVisible.expandedId, expandVisible.fitOpen, goStageNeighbor]);

  /** Ticks a tile: with Shift the range from the anchor, otherwise this tile alone. */
  function tickTile(batchId: string, shift: boolean) {
    const tick = tileTick(tileOrder, rangeAnchor.current, batchId, shift);
    rangeAnchor.current = tick.anchor;
    const ids = tick.tiles.flatMap(
      (id) => batches.find((entry) => entry.id === id)?.items.map((item) => item.id) ?? [],
    );
    if (tick.range) pickGroup(ids, true);
    else toggleIds(ids);
  }

  function tileClick(
    event: MouseEvent<HTMLElement>,
    batch: GenerationBatch,
    openId: string,
    mediaType: string | null,
  ) {
    // Shift ticks every tile from the anchor through this one, in grid order across days.
    if (event.shiftKey) {
      tickTile(batch.id, true);
      return;
    }
    // Cmd or Ctrl ticks or unticks this tile alone.
    if (event.metaKey || event.ctrlKey) {
      tickTile(batch.id, false);
      return;
    }
    rangeAnchor.current = batch.id;
    // Every tile opens the stage under its row, replacing whatever was open (#115). On a phone the
    // peek covers the page, so only a set of several opens there, as before.
    if (!phoneLayout() || batch.items.length > 1 || expandVisible.expandedId === batch.id) {
      commit({
        type: "tile",
        batchId: batch.id,
        count: batch.items.length,
        openId,
        mediaType,
      });
    }
    // The detail panel (the peek on a phone) shows what was clicked.
    onSelect(openId);
  }

  /** `dayLabel` marks the first tile of a day; the grid itself never breaks between days. */
  function batchTile(batch: GenerationBatch, dayLabel?: string) {
    const cover = coverGeneration(batch.items);
    const openId = cover?.id ?? batch.items[0]?.id ?? batch.id;
    const mediaType = batch.items.some((item) => item.mediaType === "video")
      ? "video"
      : (cover?.mediaType ?? null);
    const multi = batch.items.length > 1;
    const expanded = expandVisible.expandedId === batch.id;
    const singleLabel = mediaType === "video" ? "video" : mediaType === "audio" ? "audio" : "image";
    const selected = batch.items.some((item) => item.id === selectedId);
    const inGallery = createGalleryOpen && historyKeySelected(galleryKeySet, batch.items);
    const dragItems = historyItemsForGallery(batch.items);
    const batchIds = batch.items.map((item) => item.id);
    const batchPicked = batchIds.length > 0 && batchIds.every((id) => livePicked.includes(id));
    return (
      <div
        key={batch.id}
        className={`history-tile${selected ? " active" : ""}${expanded ? " is-open" : ""}${inGallery ? " is-gallery" : ""}${batchPicked ? " is-picked" : ""}`}
        data-batch-id={batch.id}
      >
        <div className="history-tile-square">
          <button
            type="button"
            className="history-tile-hit"
            draggable={dragItems.length > 0}
            onPointerDown={notePointer}
            onMouseDown={(event) => {
              // Shift-click ticks a range; keep it from selecting the page's text.
              if (event.shiftKey) event.preventDefault();
            }}
            onDragStart={(event) => rememberHistoryDrag(event, batch.items)}
            onDragEnd={finishHistoryDrag}
            aria-expanded={createGalleryOpen ? undefined : expanded}
            aria-pressed={createGalleryOpen ? inGallery : undefined}
            aria-label={
              createGalleryOpen
                ? inGallery
                  ? multi
                    ? `Remove ${batch.items.length} variations from gallery`
                    : `Remove ${singleLabel} from gallery`
                  : multi
                    ? `Add ${batch.items.length} variations to gallery`
                    : `Add ${singleLabel} to gallery`
                : expanded
                  ? multi
                    ? `Collapse ${batch.items.length} variations`
                    : `Collapse ${singleLabel}`
                  : multi
                    ? `${batch.items.length} variations`
                    : `Open ${singleLabel}`
            }
            title={cover?.prompt || "Generation"}
            onClick={(event) => {
              historyClick(event, () => {
                if (createGalleryOpen) {
                  onToggleHistory(batch.items);
                  return;
                }
                tileClick(event, batch, openId, mediaType);
              });
            }}
          >
            <div className="history-tile-media">
              {cover ? <TileFace item={cover} /> : null}
            </div>
          </button>
          <label className="gallery-select history-select">
            <input
              type="checkbox"
              checked={batchPicked}
              aria-label={`Select ${multi ? `${batch.items.length} ${singleLabel}s` : singleLabel}`}
              onChange={(event) => {
                const native = event.nativeEvent;
                tickTile(batch.id, "shiftKey" in native && native.shiftKey === true);
              }}
            />
          </label>
          {inGallery ? (
            <span className="history-gallery-mark" aria-hidden="true">
              ✓
            </span>
          ) : null}
          {multi ? <span className="history-count">{batch.items.length}</span> : null}
          {dayLabel ? <h2 className="history-tile-day">{dayLabel}</h2> : null}
          {onDelete ? (
            <DeleteMenu
              className="media-delete"
              count={batchIds.length}
              elsewhere={elsewhereLabel(batch.items)}
              label={multi ? `Delete ${batchIds.length} ${singleLabel}s` : `Delete ${singleLabel}`}
              onChoose={(scope) => deleteIds(batchIds, scope)}
            >
              <TrashIcon />
            </DeleteMenu>
          ) : null}
        </div>
      </div>
    );
  }

  function rowDetail(openBatch: GenerationBatch) {
    const preview =
      openBatch.items.find((item) => item.id === expandVisible.previewId) ?? openBatch.items[0] ?? null;
    if (!preview) return null;
    const readyInGroup = completedMedia(openBatch.items);
    const canFit = canOpenFit(preview);
    const fill = stageFillUrl(preview);
    const batchSlides = fitSlides(openBatch.items);
    const groupCycle = batchSlides.length > 1;
    return (
      <div className="history-row-detail" ref={expandedTileRef} key={`${openBatch.id}-detail`}>
        <div className="history-expand">
          <div className="history-expand-frame" data-media={preview.mediaType}>
            {fill ? (
              <span
                className="history-stage-fill"
                style={{ backgroundImage: `url(${JSON.stringify(fill)})` }}
                aria-hidden="true"
              />
            ) : null}
            {canFit && preview.mediaType !== "video" ? (
              <button
                type="button"
                className="history-expand-preview"
                draggable={historyItemsForGallery([preview]).length > 0}
                onPointerDown={notePointer}
                onDragStart={(event) => rememberHistoryDrag(event, [preview])}
                onDragEnd={finishHistoryDrag}
                aria-label={createGalleryOpen ? "Add preview to gallery" : "View full size"}
                aria-pressed={
                  createGalleryOpen ? historyKeySelected(galleryKeySet, [preview]) : undefined
                }
                data-preview-id={preview.id}
                onClick={(event) => {
                  historyClick(event, () => {
                    if (createGalleryOpen) {
                      onToggleHistory([preview]);
                      return;
                    }
                    commit({ type: "preview" });
                  });
                }}
              >
                <div className="history-tile-media">
                  <PreviewFace item={preview} />
                </div>
              </button>
            ) : (
              <div
                className={`history-expand-preview${
                  preview.mediaType === "video" && preview.resultUrl ? " is-video" : ""
                }`}
                data-preview-id={preview.id}
                draggable={
                  preview.mediaType === "video" && preview.resultUrl
                    ? historyItemsForGallery([preview]).length > 0
                    : undefined
                }
                data-gallery-pick={createGalleryOpen ? "true" : undefined}
                aria-label={
                  preview.mediaType === "video" && preview.resultUrl
                    ? createGalleryOpen
                      ? "Add preview to gallery"
                      : "Play video"
                    : undefined
                }
                aria-pressed={
                  preview.mediaType === "video" && preview.resultUrl && createGalleryOpen
                    ? historyKeySelected(galleryKeySet, [preview])
                    : undefined
                }
                onPointerDown={
                  preview.mediaType === "video" && preview.resultUrl ? notePointer : undefined
                }
                onDragStart={
                  preview.mediaType === "video" && preview.resultUrl
                    ? (event) => {
                        const target = event.target;
                        if (target instanceof Element && target.closest(".video-player-bar, .history-video-hit")) {
                          event.preventDefault();
                          return;
                        }
                        rememberHistoryDrag(event, [preview]);
                      }
                    : undefined
                }
                onDragEnd={
                  preview.mediaType === "video" && preview.resultUrl ? finishHistoryDrag : undefined
                }
                onClick={
                  preview.mediaType === "video" && preview.resultUrl
                    ? (event) => {
                        const target = event.target;
                        if (target instanceof Element && target.closest(".video-player-bar")) return;
                        historyClick(event, () => {
                          if (createGalleryOpen) {
                            onToggleHistory([preview]);
                            return;
                          }
                          const node = enlargedVideoRef.current;
                          if (!node) return;
                          togglePlayback(node);
                        });
                      }
                    : undefined
                }
                onKeyDown={
                  preview.mediaType === "video" && preview.resultUrl
                    ? (event: KeyboardEvent<HTMLDivElement>) => {
                        const target = event.target;
                        if (target instanceof Element && target.closest(".video-player-bar")) return;
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        event.currentTarget.click();
                      }
                    : undefined
                }
              >
                <div className="history-tile-media">
                  <PreviewFace
                    item={preview}
                    videoRef={preview.mediaType === "video" ? enlargedVideoRef : undefined}
                  />
                </div>
              </div>
            )}
            {preview.status === "succeeded" && preview.resultUrl ? (
              <div className="media-actions">
                <DownloadButton
                  label="Download"
                  onDownload={() =>
                    void downloadMedia(
                      preview.resultUrl ?? "",
                      downloadFilename(preview),
                    )
                  }
                />
                {readyInGroup.length > 1 ? (
                  <DownloadButton
                    className="media-download-all"
                    caption="All"
                    label={`Download all ${readyInGroup.length} completed`}
                    onDownload={() => void downloadAllMedia(readyInGroup)}
                  />
                ) : null}
              </div>
            ) : null}
            <label className="gallery-select history-select">
              <input
                type="checkbox"
                checked={livePicked.includes(preview.id)}
                aria-label={
                  openBatch.items.length > 1
                    ? `Select variation ${openBatch.items.findIndex((entry) => entry.id === preview.id) + 1}`
                    : "Select this one"
                }
                onChange={() => toggleIds([preview.id])}
              />
            </label>
            {canFit && preview.mediaType !== "video" ? <ExpandCorners /> : null}
            {!expandVisible.fitOpen && stageNeighbor.prev ? (
              <button
                type="button"
                className="icon-btn history-stage-nav is-prev"
                aria-label="Previous"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  goStageNeighbor(-1);
                }}
              >
                ‹
              </button>
            ) : null}
            {!expandVisible.fitOpen && stageNeighbor.next ? (
              <button
                type="button"
                className="icon-btn history-stage-nav is-next"
                aria-label="Next"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  goStageNeighbor(1);
                }}
              >
                ›
              </button>
            ) : null}
          </div>
          {openBatch.items.length > 1 ? (
            <div className="history-expand-versions" role="list" aria-label="Versions">
              {versionsBesidePreview(openBatch.items, preview.id).map((item) => {
                const index = openBatch.items.findIndex((entry) => entry.id === item.id);
                return (
                  <div key={item.id} className="history-version-wrap" role="listitem">
                  <button
                    type="button"
                    draggable={historyItemsForGallery([item]).length > 0}
                    onPointerDown={notePointer}
                    onDragStart={(event) => rememberHistoryDrag(event, [item])}
                    onDragEnd={finishHistoryDrag}
                    className={`history-version${
                      createGalleryOpen && historyKeySelected(galleryKeySet, [item]) ? " is-gallery" : ""
                    }`}
                    aria-label={
                      createGalleryOpen
                        ? historyKeySelected(galleryKeySet, [item])
                          ? `Remove variation ${index + 1} from gallery`
                          : `Add variation ${index + 1} to gallery`
                        : `Show variation ${index + 1}`
                    }
                    aria-pressed={
                      createGalleryOpen ? historyKeySelected(galleryKeySet, [item]) : undefined
                    }
                    onClick={(event) => {
                      historyClick(event, () => {
                        if (createGalleryOpen) {
                          onToggleHistory([item]);
                          return;
                        }
                        commit({ type: "version", versionId: item.id });
                        onSelect(item.id);
                      });
                    }}
                  >
                    <div className="history-tile-media">
                      <TileFace item={item} />
                    </div>
                  </button>
                  <label className="gallery-select history-select">
                    <input
                      type="checkbox"
                      checked={livePicked.includes(item.id)}
                      aria-label={`Select variation ${index + 1}`}
                      onChange={() => toggleIds([item.id])}
                    />
                  </label>
                  </div>
                );
              })}
            </div>
          ) : null}
          {preview.prompt || preview.model ? (
            <ExpandPrompt
              prompt={preview.prompt ?? ""}
              written={preview.writtenPrompt}
              model={preview.model}
              mode={preview.mode}
              providerText={generationProviderText(preview, providerNames === true)}
            />
          ) : null}
          {expandVisible.fitOpen && canFit && preview.resultUrl ? (
            <FullSizeMedia
              src={preview.resultUrl}
              alt={preview.prompt || "Library item"}
              slides={batchSlides}
              activeId={preview.id}
              onSlide={groupCycle ? (id) => commit({ type: "version", versionId: id }) : undefined}
              onNeighbor={groupCycle ? undefined : (delta) => goStageNeighbor(delta)}
              neighborPrev={groupCycle ? false : Boolean(stageNeighbor.prev)}
              neighborNext={groupCycle ? false : Boolean(stageNeighbor.next)}
              onClose={() => commit({ type: "close-fit" })}
            />
          ) : null}
        </div>
        <HistoryGroupBar
          items={openBatch.items}
          shown={preview}
          picked={livePicked}
          onPickGroup={pickGroup}
          attachedIds={attachedIds}
          attachSupported={attachSupported}
          onAttach={onAttach}
          summaries={gallerySummaries}
          onAdd={onHistoryAddToGallery}
          onCreate={onHistoryCreateGallery}
          slotChoices={slotChoices}
          onAddToSlot={onAddToSlot}
          onCreateSlot={onCreateSlot}
          onDelete={onDelete ? deleteIds : undefined}
          projects={projects}
          onAssignProject={onAssignProject}
          onCountRuns={onCountRuns}
        />
      </div>
    );
  }

  return (
    <aside className="sidebar is-page" id="media-library">
      <div className="sidebar-header">
        <div className="library-page-title">
          <h1>{galleriesPage ? "Galleries" : "Library"}</h1>
          {attachedCount > 0 && onBackToCreate ? (
            <p className="library-attached" role="status">
              Attached {attachedCount} ·{" "}
              <button type="button" className="library-back" onClick={onBackToCreate}>
                Back to Create
              </button>
            </p>
          ) : null}
        </div>
        <div className="sidebar-header-actions">
          {onBuilderToggle ? (
            <button
              type="button"
              className={`ghost-btn page-builder-toggle${builderShown ? " active" : ""}`}
              aria-pressed={builderShown}
              onClick={onBuilderToggle}
            >
              Builder
            </button>
          ) : null}
          <button
            type="button"
            className={`ghost-btn${galleriesPage ? " active" : ""}`}
            aria-pressed={galleriesPage}
            onClick={() => {
              if (createGalleryOpen) onCreateGalleryClose();
              onShowGalleryList?.();
              onManagingGallery(false);
              onPaneChange(galleriesPage ? "history" : "galleries");
            }}
          >
            Galleries
          </button>
          <button
            type="button"
            className={`ghost-btn${createGalleryOpen ? " active" : ""}`}
            aria-expanded={createGalleryOpen}
            aria-controls="create-gallery"
            onClick={() => {
              onManagingGallery(false);
              onCreateGallery();
            }}
          >
            Create gallery
          </button>
          {onDownloadAll && readyAll.length > 0 ? (
            <button
              type="button"
              className="ghost-btn"
              disabled={downloadingAll}
              onClick={onDownloadAll}
            >
              {downloadingAll ? (
                <Loader size="sm" label="Downloading…" />
              ) : hasMore ? (
                "Download loaded"
              ) : (
                "Download all"
              )}
            </button>
          ) : null}
          <PanelPlaceSwitch />
          {onClose ? (
            <button
              type="button"
              className="icon-btn sidebar-close"
              aria-label="Close library"
              onClick={onClose}
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      {createGalleryOpen ? (
        <CreateGalleryPalette
          name={galleryName}
          onNameChange={onGalleryNameChange}
          items={galleryItems}
          saving={gallerySaving}
          adding={galleryAdding}
          status={galleryStatus}
          accept={galleryAccept}
          dropLabel={galleryDropLabel}
          onAddFiles={onGalleryAddFiles}
          onDropHistory={onDropHistoryMedia}
          onRemove={onGalleryRemove}
          onSave={onCreateGallerySave}
          onClose={onCreateGalleryClose}
        />
      ) : null}

      {galleriesOpen && collectionView && !galleryDetail ? (
        <CollectionView
          view={collectionView}
          summaries={gallerySummaries}
          onOpenGallery={(id) => {
            onManagingGallery(true);
            onGalleryOpen(id);
          }}
          onRenameGallery={onGalleryRename}
          onDeleteGallery={onGalleryDelete}
          onAddToGallery={onHistoryAddToGallery}
          onCreateGallery={onHistoryCreateGallery}
          slotChoices={slotChoices}
          onAddToSlot={onAddToSlot}
          onCreateSlot={onCreateSlot}
        />
      ) : galleriesOpen ? (
        <GalleryBrowser
          slotChoices={slotChoices}
          onAddToSlot={onAddToSlot}
          onCreateSlot={onCreateSlot}
          collections={collections}
          onOpenCollection={onOpenCollection}
          collectionName={galleryDetail ? (collectionView?.collection.name ?? null) : null}
          onList={() => {
            onShowGalleryList?.();
            onManagingGallery(false);
          }}
          summaries={gallerySummaries}
          loading={galleriesLoading}
          detail={galleryDetail}
          galleryId={galleryId}
          name={galleryName}
          caption={galleryCaption}
          handle={galleryHandle}
          take={galleryTake}
          onHandleChange={onGalleryHandleChange}
          onTakeChange={onGalleryTakeChange}
          onCaptionChange={onGalleryCaptionChange}
          onLabelChange={onGalleryLabelChange}
          onNoteChange={onGalleryNoteChange}
          onSetNote={onGallerySetNote}
          items={galleryItems}
          saving={gallerySaving}
          status={galleryStatus}
          skipped={gallerySkipped}
          onOpen={(id) => {
            onManagingGallery(true);
            onGalleryOpen(id);
          }}
          onBack={() => onManagingGallery(false)}
          onNameChange={onGalleryNameChange}
          onSave={onManageGallerySave}
          onAttach={onGalleryAttach}
          attachedKeys={attachedMediaKeys}
          onRemove={onGalleryRemove}
          onRoleChange={onGalleryRoleChange}
          onFeature={onGalleryFeature}
          onReorder={onGalleryReorder}
          onTileDrag={onGalleryTileDrag}
          onDelete={() => onGalleryDelete()}
          onRenameGallery={onGalleryRename}
          onDeleteGallery={onGalleryDelete}
          onDeleteSelected={onGalleryDeleteSelected}
          onDeleteFiles={onGalleryDeleteFiles}
          onPlaceSelected={onGalleryPlace}
          adding={galleryAdding}
          accept={galleryAccept}
          dropLabel={galleryDropLabel}
          onAddFiles={onGalleryAddFiles}
          onImportInto={onGalleryImportInto}
          onDropHistory={onDropHistoryMedia}
        />
      ) : null}

      {!galleriesOpen ? (
      <>
      <div className="tag-filter">
        <div className="history-kind" role="radiogroup" aria-label="Media type">
          {MEDIA_FILTERS.map((filter) => (
            <button
              key={filter.id || "all"}
              type="button"
              role="radio"
              aria-checked={media === filter.id}
              className={`ghost-btn${media === filter.id ? " active" : ""}`}
              onClick={() => onMedia?.(filter.id)}
            >
              {filter.label}
            </button>
          ))}
          {loadedIds.length > 0 ? (
            <button type="button" className="ghost-btn" onClick={toggleLoaded}>
              {loadedSelected ? "Clear" : "Select loaded"}
            </button>
          ) : null}
          {onClearFailed && unfinishedCount > 0 ? (
            <button
              type="button"
              className="ghost-btn"
              disabled={clearingFailed}
              onClick={onClearFailed}
            >
              {clearingFailed ? "Clearing…" : "Clear failed"}
            </button>
          ) : null}
        </div>
        <div className="history-facets">
          <select
            className={`history-facet-select${providerFilter ? " is-set" : ""}`}
            aria-label="Provider"
            value={providerFilter}
            onChange={(event) => onProviderFilter?.(event.target.value)}
          >
            <option value="">All providers</option>
            {providerSelectOptions(providerChoices, providerFilter).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            className={`history-facet-select${modelFilter ? " is-set" : ""}`}
            aria-label="Model"
            value={modelFilter}
            onChange={(event) => onModelFilter?.(event.target.value)}
          >
            <option value="">All models</option>
            {modelSelectOptions(modelChoices, providerFilter, modelFilter).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <input
          className="tag-filter-input"
          value={tagInput}
          placeholder="Filter by tag"
          aria-label="Filter by tag"
          onChange={(event) => onTagInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onTagInput("");
            if (event.key === "Enter" && previews[0]) {
              event.preventDefault();
              onTagInput(previews[0]);
            }
          }}
        />
        {previews.length > 0 ? (
          <div className="tag-preview" role="listbox" aria-label="Matching tags">
            {previews.map((tag) => (
              <button
                key={tag.toLowerCase()}
                type="button"
                className={`tag-chip preview${tagInput.trim().toLowerCase() === tag.toLowerCase() ? " active" : ""}`}
                onClick={() => onTagInput(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        ) : tagInput.trim() && allTags.length > 0 ? (
          <div className="tag-preview-empty">No tags match “{tagInput.trim()}”</div>
        ) : null}
      </div>

      <div className="library-page-body">
      <div className="library-page-main">
      {livePicked.length > 0 && !groupOwnsPicks ? (
        <div className="history-bulk">
          <span className="gallery-bulk-count">
            {livePicked.length} selected
          </span>
          <button
            type="button"
            className="ghost-btn"
            disabled={pickedReady.length === 0 || downloadingPicked}
            onClick={() => void downloadPicked()}
          >
            {downloadingPicked ? "Downloading…" : "Download"}
          </button>
          {onAttach ? (
            <button type="button" className="ghost-btn" onClick={attachPicked}>
              Attach
            </button>
          ) : null}
          <button type="button" className="ghost-btn" title="Clear the selection" onClick={clearPicked}>
            Clear
          </button>
          {pickedDrafts.length > 0 ? (
            <HistoryGalleryActions
              items={pickedDrafts}
              summaries={gallerySummaries}
              onAdd={onHistoryAddToGallery}
              onCreate={onHistoryCreateGallery}
              placement="below"
            />
          ) : null}
          {pickedDrafts.length > 0 ? (
            <SlotAddActions
              items={pickedDrafts}
              slots={slotChoices}
              onAdd={onAddToSlot}
              onCreate={onCreateSlot}
              placement="below"
            />
          ) : null}
          {projects && onAssignProject ? (
            <ProjectAssignMenu
              items={pickedItems}
              loaded={generations}
              projects={projects}
              onAssign={onAssignProject}
              onCountRuns={onCountRuns}
              label={addToProjectLabel(livePicked.length)}
              placement="below"
            />
          ) : null}
          {onDelete ? (
            <DeleteMenu
              count={livePicked.length}
              elsewhere={elsewhereLabel(pickedItems)}
              onChoose={(scope) => deleteIds(livePicked, scope)}
            />
          ) : null}
          {bulkNote ? <span className="history-bulk-note">{bulkNote}</span> : null}
        </div>
      ) : null}

      <div className="history" ref={historyRef}>
          {loading && batches.length === 0 ? (
            <div className="history-grid">
              <div className="history-empty">
                <Loader size="md" label="Loading library…" />
              </div>
            </div>
          ) : batches.length === 0 ? (
            <div className="history-grid">
              <div className="history-empty">
                {emptyLibraryMessage(appliedTag, media, loadError, providerFilter, modelFilter)}
              </div>
            </div>
          ) : (
            // One continuous grid so every row is full; the first tile of each day carries its date.
            // Dense flow: an opened set spans the row under its tile, whatever the column count.
            <div className="history-grid history-days">
              {days.flatMap((day) =>
                day.batches.map((batch, index) => (
                  <Fragment key={batch.id}>
                    {batchTile(batch, index === 0 ? day.label : undefined)}
                    {batch.id === expandVisible.expandedId ? rowDetail(batch) : null}
                  </Fragment>
                )),
              )}
            </div>
          )}
          {batches.length > 0 ? (
            <div className="history-more" ref={moreRef}>
              {loadMoreFailed ? (
                <p className="history-more-note" role="alert">
                  Couldn’t load more.{" "}
                  <button type="button" className="ghost-btn" onClick={onLoadMore}>
                    Retry
                  </button>
                </p>
              ) : loadingMore || loading ? (
                // A refresh of page 1 keeps the tiles already shown; the loader says something is coming.
                <Loader size="md" label={loading ? "Refreshing…" : "Loading more…"} />
              ) : !hasMore ? (
                <p className="history-more-note">That’s everything</p>
              ) : null}
            </div>
          ) : null}
      </div>
      </div>
      {detail}
      </div>
      </>
      ) : null}
    </aside>
  );
}
