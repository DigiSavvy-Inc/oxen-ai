import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ALL_MODES,
  MODE_LABELS,
  estimateGenerationCost,
  mentionChipLabel,
  modeHasReferenceGallery,
  modeIsVideo,
  modelSupportsMode,
  slotRequired,
  type GenerationMode,
  type ModelControls,
  type OxenModel,
  type ProjectPrompt,
  type SavedPrompt,
  type StudioLook,
} from "../lib/api";
import { LookPicker, type LookDraft } from "./LookPicker";
import { ProjectPromptPicker } from "./ProjectPromptPicker";
import { everySceneCounts, onProjectPrompts } from "../../worker/project-prompts";
import {
  attachmentForMention,
  deleteMentionToken,
  filterMentionItems,
  insertMentionToken,
  mentionAtCaret,
  mentionKeyAction,
  mentionOrdered,
  placeMentionPreview,
  stepMentionHot,
  promptParts,
  tokenForItem,
  type PromptMention,
} from "../lib/mentions";
import { shortenFileName } from "../lib/files";
import {
  providerDisplayLabel,
  quoteLabel,
  type ProviderId,
  type ProviderQuote,
  type ProviderSummary,
} from "../lib/providers";
import {
  PHONE_LAYOUT_QUERY,
  anchorHoldDelta,
  applyAnchorDelta,
  holdPromptAnchor,
  shouldHoldPage,
} from "../lib/scroll-hold";
import { advancedOpenAfterToggle, settingsSummary } from "../lib/builder";
import { escapeTaken } from "../lib/escape-layer";
import { modelLabel } from "../lib/model-menu";
import { attachSectionCount, attachSections, dropsBefore, sectionMoveTarget, type AttachSectionKind } from "../lib/attach-sections";
import { copyPromptText, pastedImages } from "../lib/clipboard";
import { prependMissingBindings, referenceBindingText, referenceRoleTitle } from "../lib/reference-roles";
import { GALLERY_ITEM_DRAG_TYPE, dropCandidates, galleryItemsForDrop, isGalleryItemDrag } from "../lib/gallery-attach";
import { namePickerChoices, nameSourceLabel, type NameCatalogGallery, type NameHover, type NamePickerChoice } from "../lib/name-mentions";
import { acceptedMediaKinds, fileAcceptValue, mediaKindPhrase, attachKindCap } from "../lib/library-refs";
import { aspectOptionLabel, aspectSelectOptions, composerAspectRatios } from "../lib/params";
import {
  durationFieldValue,
  durationToSend,
  nearestDurationValue,
  normalizeMediaRole,
  numericControlValue,
  referenceRoleLabel,
  referenceRoleUsesFace,
  referenceTaskHint,
  referenceTaskLabel,
  seedanceReferenceVideoRatio,
  snapNumericControl,
  REFERENCE_ROLES,
  type DurationControl,
  type MediaRole,
} from "../../worker/schema";
import type { GalleryDraftItem } from "../lib/gallery-draft";
import { AudioAttachControl, ExpandMediaButton } from "./MediaLightbox";
import { Loader } from "./Loader";
import { ModelMenu } from "./ModelMenu";

const EMPTY_GALLERIES: NameCatalogGallery[] = [];

type AttachItem = {
  name: string;
  preview: string;
  kind: "image" | "video" | "audio";
  role?: string;
  /** Project-owned reference number. Chips without one are numbered by position. */
  number?: number;
  /** @Handle or @Handle.label when this chip came from a name mention. */
  via?: string;
  origin?: "hand" | "name";
  /** This image is the frame the video starts or ends on. */
  frame?: "first" | "last" | null;
  /** Attached but not mentioned in the prompt, so it stays out of the request. */
  held?: boolean;
};

/**
 * Which chip the phone's reference sheet belongs to: the remembered position while the same file
 * is there, else the file with that name closest to it, else none. One index means one sheet,
 * even when two files share a name.
 */
function resolveRefSheetIndex(
  items: readonly AttachItem[],
  sheet: { index: number; kind: AttachItem["kind"]; name: string } | null,
): number | null {
  if (!sheet) return null;
  const at = items[sheet.index];
  if (at && at.kind === sheet.kind && at.name === sheet.name) return sheet.index;
  let best: number | null = null;
  items.forEach((item, index) => {
    if (item.kind !== sheet.kind || item.name !== sheet.name) return;
    if (best == null || Math.abs(index - sheet.index) < Math.abs(best - sheet.index)) best = index;
  });
  return best;
}

function frameLabel(frame: "first" | "last"): string {
  return frame === "first" ? "First frame" : "Last frame";
}

/** Kind name, count against the model's limit, and a note when the model takes none. */
function AttachSectionHead({ label, count, unused }: { label: string; count: string; unused: boolean }) {
  return (
    <div className="attach-section-head">
      <span className="attach-section-label">{label}</span>
      <span className="attach-section-count">{count}</span>
      {unused ? <span className="attach-section-note">Not used by this model</span> : null}
    </div>
  );
}

function faceFieldForKind(kind: AttachItem["kind"]): "input_face_images" | "input_face_videos" | null {
  switch (kind) {
    case "image":
      return "input_face_images";
    case "video":
      return "input_face_videos";
    case "audio":
      return null;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function ToolbarField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="toolbar-field">
      <span className="toolbar-field-label">{label}</span>
      {children}
    </label>
  );
}

function RangeField({
  label,
  control,
  value,
  onChange,
}: {
  label: string;
  control: DurationControl | null;
  value: string;
  onChange?: (value: string) => void;
}) {
  if (!control || control.kind !== "int" || !onChange) return null;
  return (
    <ToolbarField label={label}>
      <input
        className="field"
        type="number"
        inputMode="decimal"
        aria-label={label}
        min={control.min}
        max={control.max}
        step={control.step ?? 1}
        value={value}
        onChange={(event) => onChange(numericControlValue(event.target.value, control))}
        onBlur={() => {
          const next = snapNumericControl(value, control);
          if (next !== value) onChange(next);
        }}
        style={{ width: 72 }}
      />
    </ToolbarField>
  );
}

function isFileDrag(event: DragEvent) {
  return Array.from(event.dataTransfer.types).includes("Files");
}

function savedPromptLabel(item: Pick<SavedPrompt, "name" | "body">): string {
  const name = item.name.trim();
  if (name) return name;
  const line = item.body.trim().split("\n")[0] ?? "";
  if (!line) return "Untitled";
  return line.length > 48 ? `${line.slice(0, 48)}…` : line;
}

export type PromptField = {
  element: HTMLTextAreaElement | null;
  place: (caret: number, prompt: string) => void;
  /** Where the caret is, or last was once the prompt lost focus. Null before the prompt is used. */
  caret: () => number | null;
};

type Props = {
  mode: GenerationMode | null;
  onModeChange: (mode: GenerationMode) => void;
  models: OxenModel[];
  preferred: OxenModel[];
  model: string;
  onModelChange: (model: string) => void;
  modelQuery: string;
  onModelQueryChange: (value: string) => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  controls: ModelControls | null;
  prompt: string;
  onPromptChange: (value: string) => void;
  draft?: boolean;
  onDraftChange?: (value: boolean) => void;
  shots?: { prompt: string; duration: string }[];
  onShotsChange?: (shots: { prompt: string; duration: string }[]) => void;
  documents?: { name: string }[];
  onClearDocument?: (index: number) => void;
  onPromptField?: (field: PromptField | null) => void;
  aspectRatio: string;
  onAspectRatioChange: (value: string) => void;
  duration: string;
  onDurationChange: (value: string) => void;
  seed: string;
  onSeedChange: (value: string) => void;
  /** A speech model's voice id; null hides the field (every model but a provider's speech model). */
  voice?: string | null;
  onVoiceChange?: (value: string) => void;
  /** Seconds of music or sound effect; null hides the field. Empty uses the model's default. */
  audioLength?: string | null;
  onAudioLengthChange?: (value: string) => void;
  numGenerations: number;
  onNumGenerationsChange: (value: number) => void;
  generateAudio: boolean;
  onGenerateAudioChange: (value: boolean) => void;
  safetyTolerance?: string;
  onSafetyToleranceChange?: (value: string) => void;
  safetyCheckerOn?: boolean;
  onSafetyCheckerChange?: (on: boolean) => void;
  moderation?: string;
  onModerationChange?: (value: string) => void;
  showLastFrame?: boolean;
  getLastFrame?: boolean;
  onGetLastFrameChange?: (value: boolean) => void;
  savedPrompts?: SavedPrompt[];
  onSavePrompt?: (name: string, body: string) => Promise<void> | void;
  onUpdateSavedPrompt?: (id: string, name: string, body: string) => Promise<void> | void;
  onDeleteSavedPrompt?: (id: string) => Promise<void> | void;
  /** The gallery panel is open. It is the Library panel on its Galleries screen. */
  galleryOpen?: boolean;
  onGalleryToggle?: () => void;
  galleryItems?: GalleryDraftItem[];
  /** A collection's All assets tile being dragged. A drop names it the way it names an open gallery's tile. */
  dragItem?: GalleryDraftItem | null;
  onGalleryAttach?: (items?: GalleryDraftItem[], caret?: number | null) => void;
  quality: string;
  onQualityChange: (value: string) => void;
  resolution: string;
  onResolutionChange: (value: string) => void;
  outputFormat: string;
  onOutputFormatChange: (value: string) => void;
  referenceTask?: string;
  /** Task values to offer whatever the model (VideoRouter picks the task first). Else the model's own. */
  taskChoices?: readonly string[];
  /** A line added under the Task hint, such as what Length means for this task. */
  taskNote?: string | null;
  onReferenceTaskChange?: (value: string) => void;
  sampleRate?: string;
  onSampleRateChange?: (value: string) => void;
  speed?: string;
  onSpeedChange?: (value: string) => void;
  volume?: string;
  onVolumeChange?: (value: string) => void;
  pitch?: string;
  onPitchChange?: (value: string) => void;
  background: string;
  onBackgroundChange: (value: string) => void;
  attachments: AttachItem[];
  onAddFiles: (files: FileList | File[] | null) => void;
  /** A pasted image was in a format Studio does not take (TIFF, HEIC). */
  onPasteUnsupported?: () => void;
  onClearAttachment: (kind: "image" | "video" | "audio", index: number) => void;
  onAttachmentRoleChange: (index: number, role: MediaRole) => void;
  onAttachmentFrameChange?: (index: number, frame: "first" | "last" | "ref") => void;
  frameFace?: { first: boolean; last: boolean };
  onFrameFaceChange?: (frame: "first" | "last", on: boolean) => void;
  onReorderAttachments: (from: number, to: number) => void;
  busy: boolean;
  error: string | null;
  onGenerate: () => void;
  canGenerate: boolean;
  /** The profile's look collection. Absent when looks are not available (signed out, share). */
  looks?: StudioLook[];
  /** Applied looks in chip order. Toggling a chip never edits the prompt. */
  appliedLooks?: StudioLook[];
  onToggleLook?: (id: string) => void;
  onCreateLook?: (draft: LookDraft) => Promise<StudioLook | null>;
  onStarLook?: (id: string, starred: boolean) => void;
  onDeleteLook?: (id: string) => void;
  /**
   * The open project's prompts in list order. Absent with no project open, and then the
   * Prompts control, the prompt chips, and the save-to-project choices do not show.
   */
  projectPrompts?: ProjectPrompt[];
  /** Project prompts on for this job. Switching one never edits the project or the text box. */
  projectPromptIds?: string[];
  onToggleProjectPrompt?: (id: string) => void;
  /** Turn every Every scene prompt back on for this job. */
  onRestoreProjectPrompts?: () => void;
  onSaveProjectPrompt?: (name: string, body: string, everyScene: boolean) => Promise<void> | void;
  /** Copy an account saved prompt into the open project as an On request prompt. */
  onCopySavedPromptToProject?: (item: SavedPrompt) => Promise<void> | void;
  /** Looks, project prompts, and scene text together run past what the job record keeps. */
  promptLengthNotice?: string | null;
  /** Why Generate is held, e.g. a mention of a reference that is not attached. */
  generateBlock?: string | null;
  /** "N of M attached" for the open project, with a way to choose which are active. */
  attachSummary?: { label: string; partial: boolean; onOpen: () => void } | null;
  modelDelivery?: string;
  deliveryNotes?: string[];
  /** Role and voice lines Studio adds for these files, listed even while switched off. */
  helperLines?: string[];
  helperLinesOn?: boolean;
  onToggleHelperLines?: (on: boolean) => void;
  /** Galleries the profile can mention by @handle. */
  mentionGalleries?: NameCatalogGallery[];
  /** Name mentions that match no gallery or label, by prompt offset. */
  missingNameStarts?: number[];
  nameHovers?: NameHover[];
  /** Take counts that were reduced, or names that were left off the send. */
  nameNotice?: string | null;
  /** Who runs this job. Oxen unless the user picked another provider for this mode (never chat). */
  provider?: ProviderId;
  /** Providers to pick from. The switch shows only with two or more. */
  providerChoices?: ProviderSummary[];
  onProviderChange?: (provider: ProviderId) => void;
  /** The provider's price for this press (non-Oxen providers). */
  providerQuote?: ProviderQuote | null;
  /** The selected provider's balance in USD, shown in parentheses on the switch. */
  providerBalance?: number | null;
  /** A second line under each model in the menu, such as its price for the current settings. */
  modelDetail?: (modelId: string) => string | null;
  /** Why a model cannot take the attached files; such rows show muted. */
  modelMisfit?: (modelId: string) => string | null;
  /** More than one provider key is saved, so the provider is named where money is committed. */
  showProviderName?: boolean;
  /** The project switcher at the left of the builder's header row. */
  projectSwitcher?: ReactNode;
  /** New in the header row: clears the builder and starts something new. */
  onStartNew?: () => void;
  /** Buy Credits with the live balance, in the builder's footer beside Generate. */
  creditMeter?: ReactNode;
  /** A control inside Audio and advanced blocks Generate (a speech model's voice), so it opens. */
  advancedBlock?: boolean;
};

const PROMPT_HEIGHT_BASE = 96;
const PROMPT_HEIGHT_MIN = 76;
const PROMPT_HEIGHT_MAX = 420;

export function Composer(props: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [caret, setCaret] = useState(0);
  const [mentionOpen, setMentionOpen] = useState(true);
  const [hotMention, setHotMention] = useState<number | null>(null);
  const [hoveredMention, setHoveredMention] = useState<{
    key: string;
    token: string;
    name: string;
    kind: AttachItem["kind"] | "note";
    preview: string;
  } | null>(null);
  const [hoverPos, setHoverPos] = useState<{ left: number; top: number } | null>(null);
  const [hoverLayout, setHoverLayout] = useState(0);
  const hoverAnchorRef = useRef<HTMLElement | null>(null);
  const hoverTipRef = useRef<HTMLDivElement | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<{ kind: AttachSectionKind; position: number } | null>(null);
  const [promptHeight, setPromptHeight] = useState(PROMPT_HEIGHT_BASE);
  const [promptMenu, setPromptMenu] = useState<"save" | "load" | null>(null);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [promptDraft, setPromptDraft] = useState<{
    id: string | null;
    name: string;
    body: string;
    /** Where a new prompt goes while a project is open. Edits of account prompts stay "account". */
    target?: "project" | "account";
    everyScene?: boolean;
  } | null>(null);
  const [savedMark, setSavedMark] = useState<string | null>(null);
  const [lookMenu, setLookMenu] = useState<{ draft: LookDraft | null } | null>(null);
  const [projectPromptMenu, setProjectPromptMenu] = useState(false);
  const [promptSelection, setPromptSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const savedMenuRef = useRef<HTMLDivElement>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<{ caret: number; prompt: string } | null>(null);
  const promptCaretReady = useRef(false);
  const attachPreviewRef = useRef<HTMLDivElement>(null);
  const releaseHold = useRef<(() => void) | null>(null);
  const anchorTop = useRef<number | null>(null);
  const lastAttach = useRef<number | null>(null);
  const lastMentions = useRef<boolean | null>(null);
  const holding = useRef(false);
  // A required control in Audio and advanced that blocks Generate keeps it open through the
  // `open` prop below, so no state has to follow the block.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // The phone's Shot settings sheet. It holds the same Settings block; desktop never opens it.
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLButtonElement>(null);
  const sheetWasOpen = useRef(false);
  // The phone's reference sheet (#112): a tapped chip opens its controls. It holds the chip's
  // position and its file, so two files with one name open one sheet, and Move keeps the sheet on
  // the moved chip.
  const [refSheet, setRefSheet] = useState<{ index: number; kind: AttachItem["kind"]; name: string } | null>(
    null,
  );
  const refSheetOpener = useRef<HTMLButtonElement | null>(null);
  const refSheetIndex = resolveRefSheetIndex(props.attachments, refSheet);
  const refSheetFor = (index: number) => index === refSheetIndex;
  // The sheet takes focus when it mounts, including after Move remounts it with its chip.
  const focusRefSheet = useCallback((node: HTMLDivElement | null) => {
    if (node && !node.contains(document.activeElement)) node.focus();
  }, []);

  const selectedModel = props.models.find((item) => item.id === props.model);
  const imageMax = attachKindCap(props.controls, props.mode, "image", selectedModel);
  const videoMax = attachKindCap(props.controls, props.mode, "video", selectedModel);
  const audioMax = attachKindCap(props.controls, props.mode, "audio", selectedModel);
  const documentMax = attachKindCap(props.controls, props.mode, "document", selectedModel);
  const acceptedKinds = acceptedMediaKinds(props.controls, props.mode, selectedModel);
  const fileAccept = fileAcceptValue(acceptedKinds);
  const dropPhrase = mediaKindPhrase(acceptedKinds);
  const imageCount = props.attachments.filter((item) => item.kind === "image").length;
  const framesOnly = Boolean(props.controls?.frames && !props.controls.frames.references);
  // A limit is known once the model's controls arrive; chat has fixed limits.
  const capsKnown = props.controls != null || props.mode === "chat";
  const sectionCaps = { image: imageMax, video: videoMax, audio: audioMax, document: documentMax };
  const mediaSections = attachSections(props.attachments, sectionCaps);
  const documentSection = attachSections(
    (props.documents ?? []).map((doc) => ({ ...doc, kind: "document" as const })),
    sectionCaps,
  )[0];
  const dragKind = dragIndex != null ? (props.attachments[dragIndex]?.kind ?? null) : null;
  const galleryAvailable = modeHasReferenceGallery(props.mode);
  const galleryOpen = galleryAvailable && props.galleryOpen === true;
  const showDropzone =
    imageMax > 0 ||
    videoMax > 0 ||
    audioMax > 0 ||
    documentMax > 0 ||
    props.mode === "image-to-image" ||
    props.mode === "reference-to-video" ||
    props.mode === "video-to-video";
  const referenceTasks = (props.taskChoices ?? props.controls?.referenceTask)?.filter(
    (value) => value === "auto" || value === "edit" || value === "extend",
  );
  const showReferenceTask = Boolean(
    referenceTasks &&
      referenceTasks.length > 0 &&
      props.onReferenceTaskChange &&
      referenceTasks.some((value) => value === "edit" || value === "extend"),
  );
  const videoCount = props.attachments.filter((item) => item.kind === "video").length;
  const clipRatio = seedanceReferenceVideoRatio(props.model, videoCount, undefined);
  const lockedAspect =
    clipRatio ??
    (showReferenceTask &&
    props.controls?.aspectLock &&
    props.referenceTask &&
    props.controls.aspectLock.tasks.includes(props.referenceTask)
      ? props.controls.aspectLock.value
      : null);
  const durationLocked = Boolean(
    showReferenceTask &&
      props.controls?.durationLock &&
      props.referenceTask &&
      props.controls.durationLock.tasks.includes(props.referenceTask),
  );
  const aspectProvider = props.provider ?? "oxen";
  const aspectListed = composerAspectRatios(props.controls, props.mode, aspectProvider);
  const aspectOptions =
    aspectProvider === "oxen"
      ? aspectSelectOptions(aspectListed, lockedAspect ?? props.aspectRatio)
      : aspectListed;
  const taskHintBase = showReferenceTask
    ? referenceTaskHint(props.referenceTask, props.controls?.outputFormat)
    : null;
  const taskHintLocked = taskHintBase && durationLocked ? `${taskHintBase} Length stays on Auto.` : taskHintBase;
  const taskHint = taskHintLocked && props.taskNote ? `${taskHintLocked} ${props.taskNote}` : taskHintLocked;
  const showAspect =
    aspectProvider === "oxen"
      ? props.mode === "text-to-audio" || props.controls?.frames
        ? Boolean(props.controls?.aspectRatios && props.controls.aspectRatios.length > 0)
        : aspectOptions.length > 0
      : aspectListed.length > 0;
  const durationControl =
    props.mode && modeIsVideo(props.mode) ? (props.controls?.duration ?? null) : null;
  const shotSummary = settingsSummary({
    model: selectedModel ? modelLabel(selectedModel) : props.model || null,
    length: durationControl ? (durationLocked ? "auto" : props.duration) : null,
    aspect: props.mode !== "chat" && showAspect ? (lockedAspect ?? props.aspectRatio) : null,
    outputs: props.mode !== "chat" ? props.numGenerations : null,
  });

  // Focus moves into the sheet when it opens, and back to the summary row when it closes.
  useEffect(() => {
    if (sheetOpen) sheetRef.current?.focus();
    else if (sheetWasOpen.current) summaryRef.current?.focus();
    sheetWasOpen.current = sheetOpen;
  }, [sheetOpen]);

  function closeRefSheet() {
    setRefSheet(null);
    const opener = refSheetOpener.current;
    if (opener?.isConnected) opener.focus();
  }
  // The sheet moves with its chip: it expects the file at the target, and finds it there or
  // nearby if the move landed elsewhere.
  function moveFromSheet(item: AttachItem, from: number, to: number) {
    setRefSheet({ index: to, kind: item.kind, name: item.name });
    props.onReorderAttachments(from, to);
  }

  // While the sheet is open Esc closes only the sheet, wherever focus is. The capture listener runs
  // before the app's own Esc, which then sees the key as taken and leaves its panels open.
  const refSheetShown = refSheetIndex != null;
  useEffect(() => {
    if (!refSheetShown) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || escapeTaken(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setRefSheet(null);
      const opener = refSheetOpener.current;
      if (opener?.isConnected) opener.focus();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [refSheetShown]);

  const billableDuration = durationControl ? durationToSend(props.duration, durationControl) : undefined;
  const cost = estimateGenerationCost({
    pricing: props.controls?.pricing ?? selectedModel?.pricing,
    numGenerations: props.numGenerations,
    duration: billableDuration,
    generateAudio: props.generateAudio,
    resolution: props.resolution,
    quality: props.quality,
  });
  const provider = props.provider ?? "oxen";
  const providerName = providerDisplayLabel(provider);
  const onOxen = provider === "oxen";
  // Oxen is priced from the model's schema; other providers by their own quote.
  const priceLabel = onOxen
    ? cost.amount != null
      ? cost.label
      : null
    : props.providerQuote
      ? quoteLabel(props.providerQuote)
      : null;
  const nameOnButton = props.showProviderName === true && props.mode !== "chat";
  const quoteNotes = !onOxen ? (props.providerQuote?.notes ?? []) : [];
  const providerOptions = props.providerChoices ?? [];

  function controlPrice(kind: "resolution" | "quality", value: string) {
    switch (kind) {
      case "resolution":
        return estimateGenerationCost({
          pricing: props.controls?.pricing ?? selectedModel?.pricing,
          numGenerations: props.numGenerations,
          duration: billableDuration,
          generateAudio: props.generateAudio,
          resolution: value,
          quality: props.quality,
        });
      case "quality":
        return estimateGenerationCost({
          pricing: props.controls?.pricing ?? selectedModel?.pricing,
          numGenerations: props.numGenerations,
          duration: billableDuration,
          generateAudio: props.generateAudio,
          resolution: props.resolution,
          quality: value,
        });
      default: {
        const _exhaustive: never = kind;
        return _exhaustive;
      }
    }
  }

  function pricedOptionLabel(kind: "resolution" | "quality", values: string[], value: string) {
    const prices = values.map((item) => controlPrice(kind, item).amount);
    const distinct = new Set(prices.filter((amount) => amount != null));
    if (distinct.size < 2) return value;
    const option = controlPrice(kind, value);
    return option.amount != null ? `${value} · ${option.label}` : value;
  }
  const faceFirst = Boolean(
    props.controls?.slots.some(
      (slot) => slot.field === "input_face_images" || slot.field === "input_face_videos",
    ),
  );
  const bindingRoleKinds = (["image", "video"] as const).filter((kind) => {
    const faceField = faceFieldForKind(kind);
    return Boolean(
      faceField &&
        props.controls?.slots.some((slot) => slot.field === faceField) &&
        props.controls?.slots.some((slot) => slot.kind === kind && !slot.field.includes("face")),
    );
  });
  const bindingText = props.controls?.mentions
    ? referenceBindingText(props.attachments, { faceFirst, roleKinds: bindingRoleKinds })
    : "";
  const mentionSource = useMemo(
    () => mentionOrdered(props.attachments, faceFirst),
    [props.attachments, faceFirst],
  );
  const mention = mentionAtCaret(props.prompt, caret);
  const mentionGalleries = props.mentionGalleries ?? EMPTY_GALLERIES;
  const fileMentionItems = useMemo(() => {
    if (!mention || mention.query.includes(".")) return [];
    return filterMentionItems(mention.query, mentionSource);
  }, [mention, mentionSource]);
  const nameMentionItems = useMemo(() => {
    if (!mention) return [];
    return namePickerChoices(mention.query, mentionGalleries);
  }, [mention, mentionGalleries]);
  type PickerEntry = { type: "file"; item: AttachItem } | { type: "name"; choice: NamePickerChoice };
  // A model that takes no references still offers names that carry a note; the note is text.
  const takesRefs = Boolean(props.controls?.mentions);
  const pickerEntries = useMemo<PickerEntry[]>(
    () => [
      ...(takesRefs ? fileMentionItems.map((item) => ({ type: "file" as const, item })) : []),
      ...nameMentionItems.map((choice) => ({ type: "name" as const, choice })),
    ],
    [fileMentionItems, nameMentionItems, takesRefs],
  );
  const showMentions = Boolean(
    mentionOpen && props.mode && props.mode !== "chat" && mention && pickerEntries.length > 0,
  );
  const highlightParts = useMemo(() => promptParts(props.prompt), [props.prompt]);
  const activeMention =
    pickerEntries.length === 0 ? 0 : Math.min(hotMention ?? 0, pickerEntries.length - 1);

  useLayoutEffect(() => {
    if (!showMentions) return;
    const menu = mentionMenuRef.current;
    const option = menu?.querySelectorAll<HTMLElement>(".mention-option")[activeMention];
    if (!menu || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = bottom - menu.clientHeight;
    }
  }, [showMentions, activeMention, pickerEntries]);

  function promptCaret(): number | null {
    const el = promptRef.current;
    if (el && document.activeElement === el) return el.selectionStart;
    if (promptCaretReady.current) return caret;
    return null;
  }

  function placeCaret(nextCaret: number, prompt: string) {
    promptCaretReady.current = true;
    pendingCaret.current = { caret: nextCaret, prompt };
    setCaret(nextCaret);
  }

  const hasSavedPrompts = (props.savedPrompts ?? []).length > 0;
  if (savedMark !== null && props.prompt !== savedMark) setSavedMark(null);
  if (!hasSavedPrompts && promptMenu === "load") {
    setPromptMenu(null);
    setPromptDraft(null);
  }
  const showSaved = savedMark !== null && props.prompt === savedMark;
  const looksEnabled = Boolean(props.looks && props.onToggleLook);
  const appliedLooks = props.appliedLooks ?? [];
  const projectPromptsEnabled = Boolean(props.projectPrompts && props.onToggleProjectPrompt);
  const projectPrompts = props.projectPrompts ?? [];
  const projectPromptIds = props.projectPromptIds ?? [];
  const onPrompts = onProjectPrompts(projectPromptIds, projectPrompts);
  const sceneCounts = everySceneCounts(projectPromptIds, projectPrompts);
  const promptsPartial = sceneCounts.on < sceneCounts.total;
  const canSaveToProject = projectPromptsEnabled && Boolean(props.onSaveProjectPrompt);
  const selectedPromptText = props.prompt
    .slice(
      Math.min(promptSelection.start, promptSelection.end),
      Math.max(promptSelection.start, promptSelection.end),
    )
    .trim();

  function readPromptSelection(el: HTMLTextAreaElement) {
    setPromptSelection({ start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 });
  }

  function openLookMenu(draft: LookDraft | null) {
    setPromptMenu(null);
    setPromptDraft(null);
    setMentionOpen(false);
    setProjectPromptMenu(false);
    setLookMenu({ draft });
  }

  function openProjectPromptMenu() {
    setPromptMenu(null);
    setPromptDraft(null);
    setMentionOpen(false);
    setLookMenu(null);
    setProjectPromptMenu(true);
  }

  function currentSelectionText(): string {
    const el = promptRef.current;
    const start = el ? Math.min(el.selectionStart, el.selectionEnd) : promptSelection.start;
    const end = el ? Math.max(el.selectionStart, el.selectionEnd) : promptSelection.end;
    return props.prompt.slice(start, end).trim() || selectedPromptText;
  }

  function saveSelectionAsLook() {
    const text = currentSelectionText();
    if (!text) return;
    openLookMenu({ name: "", body: text, group: null });
  }

  function saveSelectionAsProjectPrompt() {
    const text = currentSelectionText();
    if (!text || !canSaveToProject) return;
    setLookMenu(null);
    setProjectPromptMenu(false);
    setMentionOpen(false);
    setPromptDraft({ id: null, name: "", body: text, target: "project", everyScene: false });
    setPromptMenu("save");
  }

  function loadSavedPrompt(body: string) {
    setMentionOpen(false);
    setPromptMenu(null);
    setPromptDraft(null);
    props.onPromptChange(body);
    placeCaret(body.length, body);
  }

  function openNewPromptDraft() {
    if (!props.prompt.trim() || (!props.onSavePrompt && !canSaveToProject)) return;
    setProjectPromptMenu(false);
    setLookMenu(null);
    // With a project open, Save prompt asks where it goes; this project is the first choice.
    setPromptDraft({
      id: null,
      name: "",
      body: props.prompt,
      target: canSaveToProject ? "project" : "account",
      everyScene: false,
    });
    setPromptMenu("save");
  }

  function openLoadMenu() {
    setPromptDraft(null);
    setPromptMenu((menu) => (menu === "load" ? null : "load"));
  }

  async function commitPromptDraft() {
    if (!promptDraft || savingPrompt) return;
    const toProject = !promptDraft.id && promptDraft.target === "project" && canSaveToProject;
    if (promptDraft.id ? !props.onUpdateSavedPrompt : toProject ? false : !props.onSavePrompt) return;
    const draft = promptDraft;
    setSavingPrompt(true);
    try {
      if (draft.id) {
        await props.onUpdateSavedPrompt?.(draft.id, draft.name, draft.body);
        setPromptDraft(null);
        setPromptMenu("load");
      } else if (toProject) {
        await props.onSaveProjectPrompt?.(draft.name, draft.body, draft.everyScene === true);
        setPromptDraft(null);
        setPromptMenu(null);
      } else {
        await props.onSavePrompt?.(draft.name, draft.body);
        setPromptDraft(null);
        setPromptMenu(null);
        setSavedMark(draft.body === props.prompt ? draft.body : null);
      }
    } catch {
      /* App surfaces the error */
    } finally {
      setSavingPrompt(false);
    }
  }

  useEffect(() => {
    if (!promptMenu) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPromptMenu(null);
        setPromptDraft(null);
      }
    }
    function onPointer(event: globalThis.PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (savedMenuRef.current?.contains(target)) return;
      setPromptMenu(null);
      setPromptDraft(null);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [promptMenu]);

  function promptEditor(submitLabel: string) {
    if (!promptDraft) return null;
    return (
      <form
        className="saved-prompt-editor"
        onSubmit={(event) => {
          event.preventDefault();
          void commitPromptDraft();
        }}
      >
        <input
          className="field"
          value={promptDraft.name}
          placeholder="Name"
          aria-label="Prompt name"
          onChange={(event) =>
            setPromptDraft((draft) => (draft ? { ...draft, name: event.target.value } : draft))
          }
        />
        <textarea
          className="field"
          value={promptDraft.body}
          aria-label="Prompt text"
          rows={3}
          onCopy={copyPromptText}
          onChange={(event) =>
            setPromptDraft((draft) => (draft ? { ...draft, body: event.target.value } : draft))
          }
        />
        {!promptDraft.id && canSaveToProject ? (
          <div className="prompt-save-target" role="radiogroup" aria-label="Save to">
            <label>
              <input
                type="radio"
                name="prompt-save-target"
                checked={promptDraft.target === "project"}
                onChange={() => setPromptDraft((draft) => (draft ? { ...draft, target: "project" } : draft))}
              />
              This project
            </label>
            <label>
              <input
                type="radio"
                name="prompt-save-target"
                checked={promptDraft.target !== "project"}
                disabled={!props.onSavePrompt}
                onChange={() => setPromptDraft((draft) => (draft ? { ...draft, target: "account" } : draft))}
              />
              My prompts
            </label>
            {promptDraft.target === "project" ? (
              <label title="Every scene prompts are on for each new job. On request prompts wait to be picked.">
                <input
                  type="checkbox"
                  checked={promptDraft.everyScene === true}
                  onChange={(event) =>
                    setPromptDraft((draft) => (draft ? { ...draft, everyScene: event.target.checked } : draft))
                  }
                />
                Every scene
              </label>
            ) : null}
          </div>
        ) : null}
        <button
          type="submit"
          className="prompt-action"
          disabled={savingPrompt || !promptDraft.name.trim() || !promptDraft.body.trim()}
        >
          {savingPrompt ? "Saving…" : submitLabel}
        </button>
      </form>
    );
  }

  useLayoutEffect(() => {
    props.onPromptField?.({
      element: promptRef.current,
      place: placeCaret,
      caret: promptCaret,
    });
    const el = promptRef.current;
    const main = el?.closest(".main");
    const phone = window.matchMedia(PHONE_LAYOUT_QUERY).matches;
    // Attachment chips lengthen the composer. On a phone that growth is added
    // below the prompt, so the prompt does not jump up over the picture.
    if (main instanceof HTMLElement) {
      const extra = phone ? (attachPreviewRef.current?.offsetHeight ?? 0) : 0;
      if (extra > 0) main.style.setProperty("--attach-grow", `${extra}px`);
      else if (main.style.getPropertyValue("--attach-grow")) main.style.removeProperty("--attach-grow");
    }
    const attachCount = props.attachments.length + (props.documents?.length ?? 0);
    const pending = pendingCaret.current;
    const placing = Boolean(pending && el && el.value === pending.prompt);
    const hold = shouldHoldPage(phone, {
      placing,
      attachChanged: lastAttach.current !== null && lastAttach.current !== attachCount,
      mentionsChanged: lastMentions.current !== null && lastMentions.current !== showMentions,
    });
    if (hold && el) {
      const delta = anchorHoldDelta(anchorTop.current, el.getBoundingClientRect().top);
      if (delta !== 0) applyAnchorDelta(el, delta);
    }
    if (placing && pending && el) {
      pendingCaret.current = null;
      const next = Math.max(0, Math.min(pending.caret, el.value.length));
      // Android pans the visual viewport to the caret. preventScroll stops the
      // immediate jump; the hold below catches the pan that arrives a frame later.
      if (phone) el.focus({ preventScroll: true });
      else el.focus();
      el.setSelectionRange(next, next);
      if (hold) {
        const delta = anchorHoldDelta(anchorTop.current, el.getBoundingClientRect().top);
        if (delta !== 0) applyAnchorDelta(el, delta);
      }
    }
    if (hold && el) {
      releaseHold.current?.();
      holding.current = true;
      const target = anchorTop.current ?? el.getBoundingClientRect().top;
      releaseHold.current = holdPromptAnchor(el, target, (top) => {
        holding.current = false;
        anchorTop.current = top;
        releaseHold.current = null;
      });
    } else if (phone && el && !holding.current) {
      anchorTop.current = el.getBoundingClientRect().top;
    }
    lastAttach.current = attachCount;
    lastMentions.current = showMentions;
  });

  useEffect(() => {
    const el = promptRef.current;
    const scroller = el?.closest(".main");
    if (!el || !(scroller instanceof HTMLElement)) return;
    const remember = () => {
      if (holding.current) return;
      if (!window.matchMedia(PHONE_LAYOUT_QUERY).matches) return;
      anchorTop.current = el.getBoundingClientRect().top;
    };
    remember();
    scroller.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("scroll", remember, { passive: true });
    const viewport = window.visualViewport;
    viewport?.addEventListener("scroll", remember, { passive: true });
    viewport?.addEventListener("resize", remember, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", remember);
      window.removeEventListener("scroll", remember);
      viewport?.removeEventListener("scroll", remember);
      viewport?.removeEventListener("resize", remember);
      releaseHold.current?.();
      const main = el.closest(".main");
      if (main instanceof HTMLElement) main.style.removeProperty("--attach-grow");
    };
  }, []);

  function syncPromptScroll() {
    const prompt = promptRef.current;
    const highlight = highlightRef.current;
    if (!prompt || !highlight) return;
    highlight.scrollTop = prompt.scrollTop;
    highlight.scrollLeft = prompt.scrollLeft;
  }

  useLayoutEffect(() => {
    syncPromptScroll();
  }, [props.prompt, promptHeight]);

  useLayoutEffect(() => {
    const main = promptRef.current?.closest(".main");
    if (!(main instanceof HTMLElement)) return;
    const extra = Math.max(0, promptHeight - PROMPT_HEIGHT_BASE);
    if (extra > 0) main.style.setProperty("--composer-grow", `${extra}px`);
    else main.style.removeProperty("--composer-grow");
    return () => {
      main.style.removeProperty("--composer-grow");
    };
  }, [promptHeight]);

  function startPromptResize(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    const startY = event.clientY;
    // On desktop the prompt fills the builder, so a drag starts from the height it shows.
    const shown = promptRef.current?.parentElement?.offsetHeight ?? 0;
    const startHeight = Math.min(PROMPT_HEIGHT_MAX, Math.max(promptHeight, shown));
    handle.setPointerCapture(event.pointerId);
    function onMove(move: globalThis.PointerEvent) {
      const next = Math.round(startHeight + (move.clientY - startY));
      setPromptHeight(Math.min(PROMPT_HEIGHT_MAX, Math.max(PROMPT_HEIGHT_MIN, next)));
    }
    function onUp() {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
    }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
  }

  function insertBindings() {
    const result = prependMissingBindings(props.prompt, bindingText);
    if (!result) return;
    props.onPromptChange(result.next);
    placeCaret(result.caret, result.next);
  }

  function insertMentionTokenAtCaret(token: string) {
    const result = insertMentionToken(props.prompt, caret, token);
    if (!result) return;
    setMentionOpen(false);
    setHotMention(null);
    props.onPromptChange(result.next);
    placeCaret(result.caret, result.next);
  }

  function insertMention(item: AttachItem) {
    const index = Math.max(0, props.attachments.indexOf(item));
    insertMentionTokenAtCaret(tokenForItem(mentionSource, item, index));
  }

  function clearMentionHover() {
    hoverAnchorRef.current = null;
    setHoveredMention(null);
    setHoverPos(null);
  }

  function openHoverCard(
    card: { key: string; token: string; name: string; kind: AttachItem["kind"] | "note"; preview: string },
    el: HTMLElement,
  ) {
    if (card.kind !== "audio" && card.kind !== "note" && !card.preview) {
      clearMentionHover();
      return;
    }
    hoverAnchorRef.current = el;
    setHoveredMention((current) => (current && current.key === card.key ? current : card));
  }

  function openMentionHover(mention: PromptMention, el: HTMLElement) {
    const item = attachmentForMention(mentionSource, mention);
    if (!item) {
      clearMentionHover();
      return;
    }
    openHoverCard(
      { key: `m-${mention.start}`, token: mention.token, name: item.name, kind: item.kind, preview: item.preview },
      el,
    );
  }

  useLayoutEffect(() => {
    const anchor = hoverAnchorRef.current;
    const tip = hoverTipRef.current;
    if (!hoveredMention || !anchor || !tip) return;
    const next = placeMentionPreview(
      anchor.getBoundingClientRect(),
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setHoverPos((current) =>
      current && current.left === next.left && current.top === next.top ? current : next,
    );
  }, [hoveredMention, hoverLayout]);

  useEffect(() => {
    if (!hoveredMention) return;
    const bump = () => setHoverLayout((n) => n + 1);
    window.addEventListener("resize", bump);
    window.addEventListener("scroll", bump, true);
    return () => {
      window.removeEventListener("resize", bump);
      window.removeEventListener("scroll", bump, true);
    };
  }, [hoveredMention]);

  function promptDragKind(event: DragEvent): "file" | "gallery" | null {
    if (isFileDrag(event)) return "file";
    if (isGalleryItemDrag(event.dataTransfer.types)) return "gallery";
    return null;
  }

  function onFileDragEnter(event: DragEvent) {
    if (!promptDragKind(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function onFileDragOver(event: DragEvent) {
    if (!promptDragKind(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function onFileDragLeave(event: DragEvent) {
    if (!promptDragKind(event)) return;
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  }

  function onFileDrop(event: DragEvent) {
    const kind = promptDragKind(event);
    if (!kind) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (kind === "gallery") {
      const id = event.dataTransfer.getData(GALLERY_ITEM_DRAG_TYPE);
      const picked = galleryItemsForDrop(dropCandidates(props.galleryItems, props.dragItem), id);
      if (picked.length !== 1) return;
      props.onGalleryAttach?.(picked, promptCaret());
      return;
    }
    props.onAddFiles(event.dataTransfer.files);
  }

  function hoverMentionAtPoint(clientX: number, clientY: number) {
    const spans = highlightRef.current?.querySelectorAll<HTMLElement>("[data-mention-start]");
    if (!spans) {
      clearMentionHover();
      return;
    }
    for (const span of spans) {
      const rect = span.getBoundingClientRect();
      if (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      ) {
        continue;
      }
      const start = Number(span.dataset.mentionStart);
      const part = highlightParts.find((entry) => entry.type !== "text" && entry.mention.start === start);
      if (!part || part.type === "text") break;
      if (part.type === "name") {
        const hover = (props.nameHovers ?? []).find((entry) => entry.start === part.mention.start);
        if (!hover) {
          clearMentionHover();
          return;
        }
        openHoverCard(
          { key: `n-${hover.start}`, token: hover.token, name: hover.name, kind: hover.kind, preview: hover.preview },
          span,
        );
        return;
      }
      openMentionHover(part.mention, span);
      return;
    }
    clearMentionHover();
  }

  return (
    <div className="composer">
      <div className="composer-layout">
      <div
        className={`composer-inner${dragging ? " is-drop-target" : ""}`}
        onDragEnter={onFileDragEnter}
        onDragOver={onFileDragOver}
        onDragLeave={onFileDragLeave}
        onDrop={onFileDrop}
      >
        <div className="builder-head">
          {props.projectSwitcher}
          <div className="builder-head-actions">
            <div className="prompt-actions builder-saved" role="group" aria-label="Saved prompts" ref={savedMenuRef}>
            <div className="saved-prompts">
              <button
                type="button"
                className="prompt-action"
                disabled={!props.prompt.trim() || savingPrompt || (!props.onSavePrompt && !canSaveToProject)}
                onClick={openNewPromptDraft}
              >
                Save prompt
              </button>
              {promptMenu === "save" && promptDraft && !promptDraft.id ? (
                <div
                  className="saved-prompts-menu"
                  role="dialog"
                  aria-label={promptDraft.target === "project" ? "Save project prompt" : "Save prompt"}
                >
                  {promptEditor("Save")}
                </div>
              ) : null}
            </div>
            {showSaved ? (
              <span className="prompt-saved" aria-live="polite">
                Saved
              </span>
            ) : null}
            {hasSavedPrompts ? (
              <div className="saved-prompts">
                <button
                  type="button"
                  className="prompt-action"
                  aria-expanded={promptMenu === "load"}
                  aria-haspopup="listbox"
                  onClick={openLoadMenu}
                >
                  Load prompt
                </button>
                {promptMenu === "load" ? (
                  <div className="saved-prompts-menu" role="listbox" aria-label="Saved prompts">
                    {promptDraft?.id ? promptEditor("Save changes") : null}
                    {(props.savedPrompts ?? []).map((item) => (
                      <div key={item.id} className="saved-prompt-row">
                        <button
                          type="button"
                          className="saved-prompt-load"
                          role="option"
                          title={item.body}
                          onClick={() => loadSavedPrompt(item.body)}
                        >
                          {savedPromptLabel(item)}
                        </button>
                        <button
                          type="button"
                          className="saved-prompt-edit"
                          aria-label={`Edit ${savedPromptLabel(item)}`}
                          onClick={() => {
                            setPromptDraft({ id: item.id, name: item.name, body: item.body });
                            setPromptMenu("load");
                          }}
                        >
                          Edit
                        </button>
                        {canSaveToProject && props.onCopySavedPromptToProject ? (
                          <button
                            type="button"
                            className="saved-prompt-edit"
                            aria-label={`Copy ${savedPromptLabel(item)} to this project`}
                            title="Copy into the open project as an On request prompt. My prompts keeps it too."
                            onClick={() => void props.onCopySavedPromptToProject?.(item)}
                          >
                            To project
                          </button>
                        ) : null}
                        {props.onDeleteSavedPrompt ? (
                          <button
                            type="button"
                            className="saved-prompt-delete"
                            aria-label="Delete saved prompt"
                            onClick={() => void props.onDeleteSavedPrompt?.(item.id)}
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            </div>
            {props.onStartNew ? (
              <button
                type="button"
                className="ghost-btn builder-new"
                title="Clear the builder and start something new"
                onClick={props.onStartNew}
              >
                New
              </button>
            ) : null}
          </div>
        </div>

        <div className="builder-refs" role="group" aria-labelledby="builder-refs-label">
          <div className="builder-refs-head">
            <span className="builder-label" id="builder-refs-label">
              References
            </span>
          {showDropzone && fileAccept ? (
            <label className="ghost-btn attach">
              Add media
              <input
                ref={fileRef}
                type="file"
                accept={fileAccept}
                multiple
                onChange={(e) => {
                  props.onAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          ) : null}
          {galleryAvailable ? (
            <button
              type="button"
              className={`gallery-toggle${galleryOpen ? " active" : ""}`}
              aria-expanded={galleryOpen}
              aria-controls="media-library"
              aria-keyshortcuts="Meta+Shift+G"
              title="Gallery (⌘⇧G)"
              onClick={() => props.onGalleryToggle?.()}
            >
              Gallery
              <span className="nav-shortcut" aria-hidden>
                <kbd>⌘</kbd>
                <kbd>⇧</kbd>
                <kbd>G</kbd>
              </span>
            </button>
          ) : null}
          </div>
        {props.attachments.length > 0 || (props.documents ?? []).length > 0 ? (
          <div className="attach-preview" ref={attachPreviewRef}>
            {/* One strip that scrolls sideways on a phone; on desktop the wrapper is invisible. */}
            <div className="attach-strip">
            {mediaSections.map((section) => {
              const indices = section.entries.map((entry) => entry.index);
              const dragPosition =
                dragIndex != null && dragKind === section.kind ? indices.indexOf(dragIndex) : -1;
              const showDropAt = (position: number) =>
                dragPosition >= 0 &&
                dropAt?.kind === section.kind &&
                dropAt.position === position &&
                position !== dragPosition &&
                position !== dragPosition + 1;
              return (
                <section
                  key={section.kind}
                  className={`attach-section is-kind-${section.kind}${capsKnown && section.unused ? " is-unused" : ""}`}
                  aria-label={section.label}
                >
                  <AttachSectionHead
                    label={section.label}
                    count={attachSectionCount(section.entries.length, capsKnown ? section.cap : null)}
                    unused={capsKnown && section.unused}
                  />
                  <div
                    className="attach-section-grid"
                    onDragOver={(event) => {
                      if (isFileDrag(event) || isGalleryItemDrag(event.dataTransfer.types)) return;
                      if (dragKind !== section.kind) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                    }}
                    onDrop={(event) => {
                      if (isFileDrag(event) || isGalleryItemDrag(event.dataTransfer.types)) return;
                      event.preventDefault();
                      const from = Number(event.dataTransfer.getData("text/plain"));
                      const position = dropAt?.kind === section.kind ? dropAt.position : indices.length;
                      setDragIndex(null);
                      setDropAt(null);
                      if (!Number.isInteger(from) || !indices.includes(from)) return;
                      props.onReorderAttachments(from, sectionMoveTarget(indices, from, position));
                    }}
                  >
                    {section.entries.map(({ item, index }, position) => {
                      const ofKind = props.attachments.filter((entry) => entry.kind === item.kind);
                      const kindIndex = ofKind.indexOf(item);
                      const token = tokenForItem(mentionSource, item, index);
                      const roleField = faceFieldForKind(item.kind);
                      const showRole = Boolean(
                        roleField &&
                          props.controls?.slots.some((slot) => slot.field === roleField) &&
                          props.controls?.slots.some(
                            (slot) => slot.kind === item.kind && !slot.field.includes("face"),
                          ),
                      );
                      const frames = props.controls?.frames ?? null;
                      const frameHasFace = item.frame
                        ? item.frame === "first"
                          ? frames?.firstFace
                          : frames?.lastFace
                        : false;
                      const referenceRole = normalizeMediaRole(item.role);
                      const chipLabel = item.frame ? frameLabel(item.frame) : mentionChipLabel(token);
                      const roleShown = showRole && !item.frame;
                      const unused = capsKnown && section.unused;
                      // Frame, face, and role controls: inline on desktop, in the reference sheet on a phone.
                      const chipControls = (
                        <>
                          {frames?.references && item.kind === "image" && item.origin !== "name" ? (
                            <select
                              className="attach-role is-plain"
                              aria-label={`Use ${token} as`}
                              title="A first or last frame is followed exactly. A reference only guides the look."
                              value={item.frame ?? "ref"}
                              onChange={(event) =>
                                props.onAttachmentFrameChange?.(
                                  index,
                                  event.target.value === "first" || event.target.value === "last"
                                    ? event.target.value
                                    : "ref",
                                )
                              }
                            >
                              <option value="ref">Reference</option>
                              <option value="first">First frame</option>
                              <option value="last">Last frame</option>
                            </select>
                          ) : null}
                          {item.frame && frameHasFace ? (
                            <label
                              className="attach-face"
                              title="Turn on when this frame shows a real person’s face. The model may block it otherwise."
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(props.frameFace?.[item.frame])}
                                onChange={(event) => props.onFrameFaceChange?.(item.frame!, event.target.checked)}
                              />
                              Real face
                            </label>
                          ) : null}
                          {roleShown ? (
                            <select
                              className={`attach-role${referenceRoleUsesFace(referenceRole) ? "" : " is-plain"}`}
                              aria-label={`Reference role for ${token}`}
                              title={referenceRoleTitle(referenceRole)}
                              value={referenceRole}
                              onChange={(event) =>
                                props.onAttachmentRoleChange(index, normalizeMediaRole(event.target.value))
                              }
                            >
                              {REFERENCE_ROLES.map((value) => (
                                <option key={value} value={value} title={referenceRoleTitle(value)}>
                                  {referenceRoleLabel(value)}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </>
                      );
                      const movable = item.origin !== "name" && indices.length > 1;
                      const refSheetNode = refSheetFor(index) ? (
                          <>
                            <button
                              type="button"
                              className="builder-sheet-scrim ref-sheet-scrim"
                              aria-label={`Close ${chipLabel}`}
                              tabIndex={-1}
                              onClick={closeRefSheet}
                            />
                            <div
                              ref={focusRefSheet}
                              className="ref-sheet"
                              role="dialog"
                              aria-modal="true"
                              aria-labelledby="ref-sheet-title"
                              tabIndex={-1}
                              onKeyDown={(event) => {
                                // Tab stays inside the sheet, so focus cannot reach the page behind it.
                                if (event.key !== "Tab") return;
                                const focusable = Array.from(
                                  event.currentTarget.querySelectorAll<HTMLElement>(
                                    "button:not(:disabled), select:not(:disabled), input:not(:disabled), audio[controls], video[controls], [tabindex]:not([tabindex='-1'])",
                                  ),
                                );
                                const first = focusable[0];
                                const last = focusable[focusable.length - 1];
                                if (!first || !last) {
                                  event.preventDefault();
                                  return;
                                }
                                const active = document.activeElement;
                                if (event.shiftKey && (active === first || active === event.currentTarget)) {
                                  event.preventDefault();
                                  last.focus();
                                } else if (!event.shiftKey && active === last) {
                                  event.preventDefault();
                                  first.focus();
                                }
                              }}
                            >
                              <div className="ref-sheet-head">
                                <h2 id="ref-sheet-title">{chipLabel}</h2>
                                <button type="button" className="ghost-btn" onClick={closeRefSheet}>
                                  Close
                                </button>
                              </div>
                              <p className="ref-sheet-name">{item.name}</p>
                              {item.via ? <p className="ref-sheet-note">From {item.via}</p> : null}
                              {item.held ? (
                                <p className="ref-sheet-note">Not sent. Mention {token} in the prompt to send it.</p>
                              ) : null}
                              {unused ? <p className="ref-sheet-note">Not used by this model</p> : null}
                              {item.preview ? (
                                <div className="ref-sheet-media">
                                  {item.kind === "image" ? (
                                    <img src={item.preview} alt={`Preview of ${chipLabel}`} />
                                  ) : item.kind === "video" ? (
                                    <video
                                      src={item.preview}
                                      controls
                                      playsInline
                                      preload="metadata"
                                      aria-label={`Play ${chipLabel}`}
                                    />
                                  ) : (
                                    <audio src={item.preview} controls preload="metadata" aria-label={`Play ${chipLabel}`} />
                                  )}
                                </div>
                              ) : null}
                              <div className="ref-sheet-controls">{chipControls}</div>
                              <div className="ref-sheet-actions">
                                {movable ? (
                                  <>
                                    <button
                                      type="button"
                                      className="ghost-btn"
                                      disabled={position === 0}
                                      onClick={() => moveFromSheet(item, index, sectionMoveTarget(indices, index, position - 1))}
                                    >
                                      Move earlier
                                    </button>
                                    <button
                                      type="button"
                                      className="ghost-btn"
                                      disabled={position === indices.length - 1}
                                      onClick={() => moveFromSheet(item, index, sectionMoveTarget(indices, index, position + 2))}
                                    >
                                      Move later
                                    </button>
                                  </>
                                ) : null}
                                <button
                                  type="button"
                                  className="ghost-btn"
                                  onClick={() => {
                                    props.onClearAttachment(item.kind, kindIndex);
                                    setRefSheet(null);
                                  }}
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </>
                        ) : null;
                      return (
                        <Fragment key={`${item.kind}-${item.name}-${index}`}>
                          {showDropAt(position) ? (
                            <div className="attach-drop-slot" aria-hidden>
                              Drop
                            </div>
                          ) : null}
                          <div
                            className={`attach-chip${dragIndex === index ? " is-dragging" : ""}${item.held ? " is-held" : ""}${item.frame ? ` is-frame is-frame-${item.frame}` : ""}`}
                            draggable={item.origin !== "name"}
                            onDragStart={(event) => {
                              // The phone's tap target covers the chip, so a drag may start from it.
                              if ((event.target as HTMLElement).closest("button:not(.attach-chip-open), select")) {
                                event.preventDefault();
                                return;
                              }
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", String(index));
                              setDragIndex(index);
                            }}
                            onDragOver={(event) => {
                              if (isFileDrag(event) || isGalleryItemDrag(event.dataTransfer.types)) return;
                              // Another kind's chip is not a drop target, so a chip stays in its own section.
                              if (dragKind !== item.kind) return;
                              event.preventDefault();
                              event.stopPropagation();
                              event.dataTransfer.dropEffect = "move";
                              const before = dropsBefore(
                                event.currentTarget.getBoundingClientRect(),
                                { x: event.clientX, y: event.clientY },
                                event.currentTarget.parentElement?.clientWidth ?? 0,
                              );
                              const next = before ? position : position + 1;
                              if (dropAt?.kind !== section.kind || dropAt.position !== next) {
                                setDropAt({ kind: section.kind, position: next });
                              }
                            }}
                            onDragEnd={() => {
                              setDragIndex(null);
                              setDropAt(null);
                            }}
                          >
                            {/* A chip that came from a name in the prompt follows the prompt, so it has no handle. */}
                            <span
                              className="attach-grip"
                              aria-hidden
                              style={item.origin === "name" ? { visibility: "hidden" } : undefined}
                            >
                              ⋮⋮
                            </span>
                            <div className="attach-thumb">
                              {item.kind === "image" ? (
                                <img src={item.preview} alt="" draggable={false} />
                              ) : item.kind === "video" ? (
                                <video
                                  src={item.preview}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  draggable={false}
                                  onLoadedData={(event) => event.currentTarget.pause()}
                                />
                              ) : (
                                <AudioAttachControl src={item.preview} name={item.name} token={token} />
                              )}
                              {item.kind !== "audio" && item.preview ? (
                                <ExpandMediaButton
                                  label={`Preview ${token}`}
                                  preview={item.preview}
                                  kind={item.kind === "video" ? "video" : "image"}
                                />
                              ) : null}
                            </div>
                            <span className="attach-chip-copy">
                              <span className="attach-chip-token">{chipLabel}</span>
                              {item.via ? (
                                <span className="attach-chip-via" title={item.via}>
                                  {item.via}
                                </span>
                              ) : null}
                              {item.held ? (
                                <span
                                  className="attach-chip-via"
                                  title={`Not sent. Mention ${token} in the prompt to send it.`}
                                >
                                  Not sent · no {token}
                                </span>
                              ) : null}
                              <span className="attach-chip-name" title={item.name}>
                                {shortenFileName(item.name)}
                              </span>
                              <span className="attach-name-tip" role="tooltip">
                                {item.name}
                              </span>
                            </span>
                            {chipControls}
                            {roleShown ? (
                              <span className={`attach-role-dot is-${referenceRole}`} aria-hidden />
                            ) : null}
                            <button
                              className="ghost-btn attach-chip-remove"
                              type="button"
                              onClick={() => props.onClearAttachment(item.kind, kindIndex)}
                            >
                              Remove
                            </button>
                            {/* Phone only: the whole chip is one tap target that opens its sheet. */}
                            <button
                              type="button"
                              className="attach-chip-open"
                              aria-label={`Open ${chipLabel}${roleShown ? ` (${referenceRoleLabel(referenceRole)})` : ""}`}
                              aria-haspopup="dialog"
                              aria-expanded={refSheetFor(index)}
                              onClick={(event) => {
                                refSheetOpener.current = event.currentTarget;
                                setRefSheet({ index, kind: item.kind, name: item.name });
                              }}
                            />
                          </div>
                          {refSheetNode}
                        </Fragment>
                      );
                    })}
                    {showDropAt(indices.length) ? (
                      <div className="attach-drop-slot" aria-hidden>
                        Drop
                      </div>
                    ) : null}
                  </div>
                </section>
              );
            })}
            {documentSection ? (
              <section
                className={`attach-section is-kind-document${capsKnown && documentSection.unused ? " is-unused" : ""}`}
                aria-label={documentSection.label}
              >
                <AttachSectionHead
                  label={documentSection.label}
                  count={attachSectionCount(
                    documentSection.entries.length,
                    capsKnown ? documentSection.cap : null,
                  )}
                  unused={capsKnown && documentSection.unused}
                />
                <div className="attach-section-grid">
                  {documentSection.entries.map(({ item: doc, index }) => (
                    <div key={`${doc.name}-${index}`} className="attach-chip">
                      <span className="attach-chip-copy">
                        <span className="attach-chip-token">PDF</span>
                        <span className="attach-chip-name" title={doc.name}>
                          {shortenFileName(doc.name)}
                        </span>
                      </span>
                      <button type="button" className="ghost-btn" onClick={() => props.onClearDocument?.(index)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
            </div>
            {bindingText || (framesOnly && imageCount > 0) || props.attachSummary ? (
              <div className="attach-actions">
                {bindingText ? (
                  <button
                    className="ghost-btn"
                    type="button"
                    title="Add a line for each reference. A line already in the prompt is left as it is. Name the people yourself."
                    onClick={insertBindings}
                  >
                    Insert bindings
                  </button>
                ) : null}
                {framesOnly && imageCount > 0 ? (
                  <span className="attach-count">
                    {imageCount < 2
                      ? "Add a second image for the last frame."
                      : "Drag to swap first and last."}
                  </span>
                ) : null}
                {props.attachSummary ? (
                  <button
                    type="button"
                    className={`ghost-btn attach-summary${props.attachSummary.partial ? " is-partial" : ""}`}
                    title="Open the references to choose which are active"
                    onClick={props.attachSummary.onOpen}
                  >
                    {props.attachSummary.label}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : props.attachSummary ? (
          <div className="attach-preview attach-preview-empty" ref={attachPreviewRef}>
            <button
              type="button"
              className={`ghost-btn attach-summary${props.attachSummary.partial ? " is-partial" : ""}`}
              title="Open the references to choose which are active"
              onClick={props.attachSummary.onOpen}
            >
              {props.attachSummary.label}
            </button>
          </div>
        ) : null}
        </div>

        <div className="prompt-drop">
          <div className="prompt-box">
            <div className="prompt-field" style={{ "--prompt-height": `${promptHeight}px` } as CSSProperties}>
            <div className="prompt-highlight" aria-hidden ref={highlightRef}>
              {highlightParts.map((part, index) => {
                if (part.type === "text") return <span key={`t-${index}`}>{part.value}</span>;
                if (part.type === "name") {
                  const missing = (props.missingNameStarts ?? []).includes(part.mention.start);
                  return (
                    <span
                      key={`n-${part.mention.start}-${part.mention.token}`}
                      data-mention-start={part.mention.start}
                      className={`prompt-mention${missing ? " is-missing" : ""}`}
                    >
                      {part.mention.token}
                    </span>
                  );
                }
                const item = attachmentForMention(mentionSource, part.mention);
                return (
                  <span
                    key={`m-${part.mention.start}-${part.mention.token}`}
                    data-mention-start={part.mention.start}
                    className={`prompt-mention${item ? "" : " is-missing"}`}
                  >
                    {part.mention.token}
                  </span>
                );
              })}
              {props.prompt.endsWith("\n") ? "\n" : null}
            </div>
            <textarea
              ref={promptRef}
              value={props.prompt}
              onCopy={copyPromptText}
              onPaste={(event) => {
                const pasted = pastedImages(event.clipboardData);
                if (pasted.text || (pasted.files.length === 0 && pasted.unsupported === 0)) return;
                event.preventDefault();
                if (pasted.files.length > 0) props.onAddFiles(pasted.files);
                if (pasted.unsupported > 0) props.onPasteUnsupported?.();
              }}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showMentions}
              aria-controls={showMentions ? "mention-menu" : undefined}
              aria-activedescendant={showMentions ? `mention-option-${activeMention}` : undefined}
              onScroll={syncPromptScroll}
              onChange={(e) => {
                setMentionOpen(true);
                props.onPromptChange(e.target.value);
                promptCaretReady.current = true;
                setCaret(e.target.selectionStart);
                readPromptSelection(e.target);
              }}
              onFocus={(e) => {
                promptCaretReady.current = true;
                setCaret(e.currentTarget.selectionStart);
                readPromptSelection(e.currentTarget);
              }}
              onClick={(e) => {
                promptCaretReady.current = true;
                setCaret(e.currentTarget.selectionStart);
                readPromptSelection(e.currentTarget);
              }}
              onSelect={(e) => readPromptSelection(e.currentTarget)}
              onKeyUp={(e) => {
                promptCaretReady.current = true;
                setCaret(e.currentTarget.selectionStart);
                readPromptSelection(e.currentTarget);
              }}
              onPointerMove={(e) => hoverMentionAtPoint(e.clientX, e.clientY)}
              onPointerLeave={() => clearMentionHover()}
              placeholder={
                props.mode === "chat"
                  ? "Ask a question. Drop an image or a PDF to include it."
                  : showDropzone
                    ? props.controls?.mentions
                      ? "Describe the shot… drop refs here, then @Image1 or @Name"
                      : props.mode === "video-to-video"
                        ? "Describe the shot… drop a clip to continue"
                        : "Describe the shot… drop keyframes here"
                    : "Describe what to generate…"
              }
              onKeyDown={(e) => {
                if (
                  (e.key === "Backspace" || e.key === "Delete") &&
                  e.currentTarget.selectionStart === e.currentTarget.selectionEnd
                ) {
                  const result = deleteMentionToken(
                    props.prompt,
                    e.currentTarget.selectionStart ?? 0,
                    e.key === "Backspace" ? "backward" : "forward",
                  );
                  if (result) {
                    e.preventDefault();
                    props.onPromptChange(result.next);
                    placeCaret(result.caret, result.next);
                    return;
                  }
                }
                if (showMentions) {
                  const action = mentionKeyAction(e.key, {
                    shiftKey: e.shiftKey,
                    metaKey: e.metaKey,
                    ctrlKey: e.ctrlKey,
                  });
                  if (action) {
                    switch (action.type) {
                      case "move":
                        e.preventDefault();
                        setHotMention((current) =>
                          stepMentionHot(current, action.delta, pickerEntries.length),
                        );
                        return;
                      case "confirm": {
                        const entry = pickerEntries[activeMention];
                        if (entry) {
                          e.preventDefault();
                          if (entry.type === "file") insertMention(entry.item);
                          else insertMentionTokenAtCaret(entry.choice.token);
                        }
                        return;
                      }
                      case "close":
                        e.preventDefault();
                        setMentionOpen(false);
                        setHotMention(null);
                        return;
                      default: {
                        const _exhaustive: never = action;
                        return _exhaustive;
                      }
                    }
                  }
                }
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && props.canGenerate && !props.generateBlock) {
                  e.preventDefault();
                  props.onGenerate();
                }
              }}
            />
          </div>
          <div className="prompt-actions">
            {looksEnabled ? (
              <div className="saved-prompts look-actions">
                <button
                  type="button"
                  className={`prompt-action${lookMenu ? " is-open" : ""}`}
                  data-look-trigger
                  aria-expanded={Boolean(lookMenu)}
                  aria-haspopup="dialog"
                  title="Apply a look: named prompt text about film, lens, light, color, era, or motion"
                  onClick={() => (lookMenu ? setLookMenu(null) : openLookMenu(null))}
                >
                  Look
                </button>
                <button
                  type="button"
                  className="prompt-action"
                  data-look-trigger
                  disabled={!selectedPromptText || !props.onCreateLook}
                  title={
                    selectedPromptText
                      ? "Turn the selected prompt text into a new look"
                      : "Select prompt text first"
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={saveSelectionAsLook}
                >
                  Save as look
                </button>
                {lookMenu ? (
                  <LookPicker
                    key={lookMenu.draft ? "draft" : "pick"}
                    looks={props.looks ?? []}
                    appliedIds={appliedLooks.map((look) => look.id)}
                    initialDraft={lookMenu.draft}
                    busy={props.busy}
                    onToggle={(id) => props.onToggleLook?.(id)}
                    onCreate={(draft) => props.onCreateLook?.(draft) ?? Promise.resolve(null)}
                    onStar={(id, starred) => props.onStarLook?.(id, starred)}
                    onDelete={(id) => props.onDeleteLook?.(id)}
                    onClose={() => setLookMenu(null)}
                  />
                ) : null}
              </div>
            ) : null}
            {projectPromptsEnabled ? (
              <div className="saved-prompts look-actions project-prompt-actions">
                <button
                  type="button"
                  className={`prompt-action${projectPromptMenu ? " is-open" : ""}`}
                  data-project-prompt-trigger
                  aria-expanded={projectPromptMenu}
                  aria-haspopup="dialog"
                  title="Switch this project's prompts on or off for this job"
                  onClick={() => (projectPromptMenu ? setProjectPromptMenu(false) : openProjectPromptMenu())}
                >
                  {promptsPartial
                    ? `Prompts · ${sceneCounts.on} of ${sceneCounts.total} on`
                    : onPrompts.length > 0
                      ? `Prompts · ${onPrompts.length}`
                      : "Prompts"}
                </button>
                {promptsPartial && props.onRestoreProjectPrompts ? (
                  <button
                    type="button"
                    className="prompt-action"
                    title="Turn the Every scene prompts back on for this job"
                    onClick={() => props.onRestoreProjectPrompts?.()}
                  >
                    Put back
                  </button>
                ) : null}
                {canSaveToProject ? (
                  <button
                    type="button"
                    className="prompt-action"
                    data-project-prompt-trigger
                    disabled={!selectedPromptText}
                    title={
                      selectedPromptText
                        ? "Keep the selected prompt text as a prompt in this project"
                        : "Select prompt text first"
                    }
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={saveSelectionAsProjectPrompt}
                  >
                    Save as project prompt
                  </button>
                ) : null}
                {projectPromptMenu ? (
                  <ProjectPromptPicker
                    prompts={projectPrompts}
                    onIds={projectPromptIds}
                    onToggle={(id) => props.onToggleProjectPrompt?.(id)}
                    onRestore={() => props.onRestoreProjectPrompts?.()}
                    onClose={() => setProjectPromptMenu(false)}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
          <div
            className="prompt-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize prompt"
            onPointerDown={startPromptResize}
          >
            <span className="prompt-resize-mark" aria-hidden>
              <span className="prompt-resize-arrow is-up" />
              <span className="prompt-resize-line" />
              <span className="prompt-resize-arrow is-down" />
            </span>
          </div>
          </div>
          {appliedLooks.length > 0 ? (
            <ul className="look-chips" aria-label="Applied looks">
              {appliedLooks.map((look, index) => (
                <li key={look.id} className="look-chip" title={look.body}>
                  <span className="look-chip-index" aria-hidden>
                    {index + 1}
                  </span>
                  <span className="look-chip-name">{look.name}</span>
                  {look.group ? <span className="look-chip-group">{look.group}</span> : null}
                  {props.onToggleLook ? (
                    <button
                      type="button"
                      className="look-chip-remove"
                      aria-label={`Remove look ${look.name}`}
                      title="Remove this look. The prompt stays as it is."
                      onClick={() => props.onToggleLook?.(look.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {projectPromptsEnabled && onPrompts.length > 0 ? (
            <ul className="look-chips prompt-chips" aria-label="Project prompts on for this job">
              {onPrompts.map((item) => (
                <li key={item.id} className="look-chip prompt-chip" title={item.body}>
                  <span className="prompt-chip-mark" aria-hidden>
                    ¶
                  </span>
                  <span className="look-chip-name">{item.name}</span>
                  {item.everyScene ? <span className="look-chip-group">Every scene</span> : null}
                  <button
                    type="button"
                    className="look-chip-remove"
                    aria-label={`Turn off ${item.name} for this job`}
                    title="Turn this prompt off for this job. The project keeps it."
                    onClick={() => props.onToggleProjectPrompt?.(item.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {props.promptLengthNotice ? <p className="composer-hint prompt-length-notice">{props.promptLengthNotice}</p> : null}
          {props.modelDelivery &&
          (props.modelDelivery !== props.prompt.trim() ||
            (props.deliveryNotes ?? []).length > 0 ||
            (props.helperLines ?? []).length > 0 ||
            nameOnButton) ? (
            <details className="model-delivery">
              <summary>What the model receives</summary>
              {nameOnButton ? <p className="model-delivery-provider">Sent to {providerName}</p> : null}
              {(props.helperLines ?? []).length > 0 && props.onToggleHelperLines ? (
                <label
                  className="model-delivery-toggle"
                  title={`Studio adds: ${(props.helperLines ?? []).join(" ")}`}
                >
                  <input
                    type="checkbox"
                    checked={props.helperLinesOn !== false}
                    onChange={(event) => props.onToggleHelperLines?.(event.target.checked)}
                  />
                  Add Studio's lines about references and voices
                </label>
              ) : null}
              {props.modelDelivery !== props.prompt.trim() ? <pre>{props.modelDelivery}</pre> : null}
              {(props.deliveryNotes ?? []).length > 0 ? (
                <ul>
                  {(props.deliveryNotes ?? []).map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </details>
          ) : null}
          {showMentions ? (
            <div className="mention-menu" id="mention-menu" role="listbox" ref={mentionMenuRef}>
              {pickerEntries.map((entry, index) => {
                const choice = entry.type === "name" ? entry.choice : null;
                const item = entry.type === "file" ? entry.item : null;
                const noteOnly = Boolean(choice && !choice.kind && choice.note);
                const kind = noteOnly ? "note" : (choice?.kind ?? item?.kind ?? "image");
                const preview = noteOnly ? choice?.note || "" : choice?.preview || item?.preview || "";
                const label = choice
                  ? `${choice.title} ${choice.token}`
                  : `${tokenForItem(mentionSource, item!, index)} · ${item!.name}`;
                return (
                  <button
                    key={choice ? choice.token : `${item?.kind}-${item?.name}-${index}`}
                    id={`mention-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={activeMention === index}
                    data-mention-kind={kind}
                    data-mention-source={choice?.source}
                    className={`mention-option${activeMention === index ? " is-hot" : ""}`}
                    onPointerMove={(event) => {
                      if (event.movementX === 0 && event.movementY === 0) return;
                      setHotMention(index);
                    }}
                    onMouseEnter={(event) => {
                      if (!choice) return;
                      if (!choice.kind && !choice.note) return;
                      openHoverCard(
                        {
                          key: choice.token,
                          token: choice.token,
                          name: choice.title,
                          kind: choice.kind ?? "note",
                          preview: choice.kind ? choice.preview : choice.note,
                        },
                        event.currentTarget,
                      );
                    }}
                    onMouseLeave={() => {
                      if (choice) clearMentionHover();
                    }}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      if (choice) insertMentionTokenAtCaret(choice.token);
                      else if (item) insertMention(item);
                    }}
                  >
                    {kind === "note" ? (
                      <span className="mention-note-preview">{preview}</span>
                    ) : kind === "image" && preview ? (
                      <img src={preview} alt="" />
                    ) : (
                      <span className="pill">{kind.slice(0, 3).toUpperCase()}</span>
                    )}
                    <span className="mention-choice">
                      {choice ? (
                        <>
                          <span className="mention-choice-name">{choice.title}</span>
                          <span className="mention-choice-handle">{choice.token}</span>
                        </>
                      ) : (
                        label
                      )}
                      {choice ? <span className="pill mention-source">{nameSourceLabel(choice.source)}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {(props.shots ?? []).length > 0 ? (
            <div className="shot-list">
              {(props.shots ?? []).map((shot, index) => (
                <div key={`shot-${index}`} className="shot-row">
                  <textarea
                    className="field"
                    aria-label={`Shot ${index + 2}`}
                    placeholder={`Shot ${index + 2}`}
                    value={shot.prompt}
                    onChange={(event) => {
                      const next = [...(props.shots ?? [])];
                      const current = next[index];
                      if (!current) return;
                      next[index] = { ...current, prompt: event.target.value };
                      props.onShotsChange?.(next);
                    }}
                  />
                  <input
                    className="field"
                    type="number"
                    inputMode="numeric"
                    aria-label={`Shot ${index + 2} duration`}
                    min={1}
                    max={30}
                    value={shot.duration}
                    onChange={(event) => {
                      const next = [...(props.shots ?? [])];
                      const current = next[index];
                      if (!current) return;
                      next[index] = { ...current, duration: event.target.value };
                      props.onShotsChange?.(next);
                    }}
                    style={{ width: 72 }}
                  />
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() =>
                      props.onShotsChange?.((props.shots ?? []).filter((_, itemIndex) => itemIndex !== index))
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {props.error ? <div className="error-banner">{props.error}</div> : null}

        {/* The phone shows one summary row; it opens the Settings block below as a sheet. */}
        <button
          ref={summaryRef}
          type="button"
          className={`builder-settings-summary${props.advancedBlock ? " needs-attention" : ""}`}
          aria-expanded={sheetOpen}
          aria-controls="builder-settings"
          onClick={() => setSheetOpen(true)}
        >
          <span className="builder-settings-summary-text">{shotSummary}</span>
          {props.advancedBlock ? <span className="builder-settings-summary-alert">A setting needs attention</span> : null}
        </button>
        {sheetOpen ? (
          <button
            type="button"
            className="builder-sheet-scrim"
            aria-label="Close shot settings"
            tabIndex={-1}
            onClick={() => setSheetOpen(false)}
          />
        ) : null}
        <div
          ref={sheetRef}
          id="builder-settings"
          className={`builder-settings${sheetOpen ? " is-sheet-open" : ""}`}
          role={sheetOpen ? "dialog" : "group"}
          aria-modal={sheetOpen || undefined}
          aria-labelledby={sheetOpen ? "builder-sheet-title" : "builder-settings-label"}
          tabIndex={sheetOpen ? -1 : undefined}
          onKeyDown={(event) => {
            if (!sheetOpen || event.key !== "Escape" || escapeTaken(event.nativeEvent)) return;
            // Claim the key, or the app's Esc would also close an open panel.
            event.preventDefault();
            event.stopPropagation();
            setSheetOpen(false);
          }}
        >
          <div className="builder-sheet-head">
            <h2 id="builder-sheet-title">Shot settings</h2>
            <button type="button" className="ghost-btn" onClick={() => setSheetOpen(false)}>
              Done
            </button>
          </div>
          <span className="builder-label" id="builder-settings-label">
            Settings
          </span>
        <div className="mode-row">
          {ALL_MODES.map((m) => {
            const unsupported = Boolean(selectedModel && !modelSupportsMode(selectedModel, m));
            return (
              <button
                key={m}
                type="button"
                className={`mode-chip${props.mode === m ? " active" : ""}${unsupported ? " is-ghost" : ""}`}
                aria-pressed={props.mode === m}
                title={
                  unsupported
                    ? `${MODE_LABELS[m]} isn’t available for this model — choosing it clears the model`
                    : MODE_LABELS[m]
                }
                onClick={() => props.onModeChange(m)}
              >
                {MODE_LABELS[m]}
              </button>
            );
          })}
        </div>
        <div className="composer-toolbar builder-main-settings">
          {/* Provider stays in view: it changes the model list and the price. */}
          {providerOptions.length > 1 && props.onProviderChange ? (
            <ToolbarField label="Provider">
              <select
                className="select"
                aria-label="Provider"
                value={provider}
                onChange={(e) => props.onProviderChange?.(e.target.value as ProviderId)}
              >
                {providerOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.id === provider && props.providerBalance != null
                      ? `${providerDisplayLabel(option.id)} ($${props.providerBalance.toFixed(2)})`
                      : providerDisplayLabel(option.id)}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}
          <ModelMenu
            models={props.models}
            preferred={onOxen ? props.preferred : []}
            value={props.model}
            query={props.modelQuery}
            onQueryChange={props.onModelQueryChange}
            onChange={props.onModelChange}
            detail={props.modelDetail ? (entry) => props.modelDetail?.(entry.id) ?? null : undefined}
            muted={props.modelMisfit ? (entry) => Boolean(props.modelMisfit?.(entry.id)) : undefined}
          />
          {props.mode !== "chat" ? (
          <>
          {/* The task slot: the row under the model. #99 (Edit / Extend task control) goes here. */}
          <div className="builder-task-slot">
          {showReferenceTask && referenceTasks ? (
            <ToolbarField label="Task">
              <select
                className="select"
                aria-label="Video task"
                value={
                  referenceTasks.find((value) => value === props.referenceTask) ?? referenceTasks[0]
                }
                onChange={(e) => props.onReferenceTaskChange?.(e.target.value)}
              >
                {referenceTasks.map((value) => (
                  <option key={value} value={value}>
                    {referenceTaskLabel(value)}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}
          </div>

          {durationLocked ? (
            <ToolbarField label="Length">
              <input className="field" aria-label="Duration" value="Auto" disabled readOnly style={{ width: 72 }} />
            </ToolbarField>
          ) : durationControl?.kind === "enum" ? (
              <ToolbarField label="Length">
                <select
                  className="select"
                  aria-label="Duration"
                  value={
                    durationControl.values.includes(props.duration)
                      ? props.duration
                      : nearestDurationValue(props.duration, durationControl)
                  }
                  onChange={(e) => props.onDurationChange(e.target.value)}
                >
                  {durationControl.values.map((value) => (
                    <option key={value} value={value}>
                      {value === "auto" ? "Auto" : value}
                    </option>
                  ))}
                </select>
              </ToolbarField>
            ) : durationControl?.kind === "int" ? (
              <ToolbarField label="Length">
                <input
                  className="field"
                  type="number"
                  inputMode="numeric"
                  aria-label="Duration"
                  min={durationControl.min}
                  max={durationControl.max}
                  step={durationControl.step ?? 1}
                  value={props.duration}
                  onChange={(e) =>
                    props.onDurationChange(durationFieldValue(e.target.value, durationControl))
                  }
                  onBlur={() => {
                    const next = nearestDurationValue(props.duration, durationControl);
                    if (next !== props.duration) props.onDurationChange(next);
                  }}
                  style={{ width: 72 }}
                />
              </ToolbarField>
            ) : null}

          {showAspect ? (
            <ToolbarField label="Aspect">
              <select
                className="select"
                value={lockedAspect ?? props.aspectRatio}
                disabled={Boolean(lockedAspect)}
                title={
                  clipRatio
                    ? "A reference video uses adaptive. Seedance follows that clip when the prompt is an extension."
                    : lockedAspect
                      ? "Edit and extend keep the reference video's aspect ratio."
                      : undefined
                }
                onChange={(e) => props.onAspectRatioChange(e.target.value)}
              >
                {aspectOptions.map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {aspectOptionLabel(ratio)}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          <ToolbarField label="Outputs">
            <select
              className="select"
              value={String(props.numGenerations)}
              onChange={(e) => props.onNumGenerationsChange(Number(e.target.value) || 1)}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </ToolbarField>
          </>
          ) : null}
        </div>
        <details
          className="builder-advanced"
          open={advancedOpen || Boolean(props.advancedBlock)}
          onToggle={(event) => {
            const details = event.currentTarget;
            const open = advancedOpenAfterToggle(details.open, Boolean(props.advancedBlock));
            if (open !== details.open) details.open = open;
            setAdvancedOpen(open);
          }}
        >
          <summary
            onClick={(event) => {
              const open = Boolean(event.currentTarget.parentElement?.hasAttribute("open"));
              // A click on an open summary closes it; while blocked that close is refused.
              if (open && advancedOpenAfterToggle(false, Boolean(props.advancedBlock))) event.preventDefault();
            }}
          >
            Audio and advanced
          </summary>
          <div className="composer-toolbar">
          {onOxen ? (
          <ToolbarField label="Favorite">
            <button
              type="button"
              className={`ghost-btn star-btn${props.isFavorite ? " active" : ""}`}
              onClick={props.onToggleFavorite}
              disabled={!props.model}
              aria-pressed={props.isFavorite}
              aria-label={props.isFavorite ? "Remove from Oxen favorites" : "Add to Oxen favorites"}
              title={props.isFavorite ? "Remove from Oxen favorites" : "Add to Oxen favorites"}
            >
              {props.isFavorite ? "★" : "☆"}
            </button>
          </ToolbarField>
          ) : null}

          {props.mode !== "chat" ? (
          <>
          {props.controls?.quality ? (
            <ToolbarField label="Quality">
              <select
                className="select"
                value={props.quality}
                onChange={(e) => props.onQualityChange(e.target.value)}
              >
                {props.controls.quality.map((value) => (
                  <option key={value} value={value}>
                    {pricedOptionLabel("quality", props.controls?.quality ?? [], value)}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          {props.controls?.resolution ? (
            <ToolbarField label="Resolution">
              <select
                className="select"
                value={
                  props.draft && props.controls.resolutionDraftLock
                    ? props.controls.resolutionDraftLock
                    : props.resolution
                }
                disabled={Boolean(props.draft && props.controls.resolutionDraftLock)}
                title={
                  props.draft && props.controls.resolutionDraftLock
                    ? "Draft stays at 480p."
                    : undefined
                }
                onChange={(e) => props.onResolutionChange(e.target.value)}
              >
                {props.controls.resolution.map((value) => (
                  <option key={value} value={value}>
                    {pricedOptionLabel("resolution", props.controls?.resolution ?? [], value)}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          {props.controls?.outputFormat ? (
            <ToolbarField label="Format">
              <select
                className="select"
                value={props.outputFormat}
                onChange={(e) => props.onOutputFormatChange(e.target.value)}
              >
                {props.controls.outputFormat.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          {props.controls?.sampleRate?.kind === "enum" ? (
            <ToolbarField label="Rate">
              <select
                className="select"
                aria-label="Sample rate"
                value={
                  props.controls.sampleRate.values.includes(props.sampleRate ?? "")
                    ? props.sampleRate
                    : nearestDurationValue(props.sampleRate ?? "", props.controls.sampleRate)
                }
                onChange={(e) => props.onSampleRateChange?.(e.target.value)}
              >
                {props.controls.sampleRate.values.map((value) => (
                  <option key={value} value={value}>
                    {value} Hz
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          <RangeField
            label="Speed"
            control={props.controls?.speed ?? null}
            value={props.speed ?? ""}
            onChange={props.onSpeedChange}
          />
          <RangeField
            label="Volume"
            control={props.controls?.volume ?? null}
            value={props.volume ?? ""}
            onChange={props.onVolumeChange}
          />
          <RangeField
            label="Pitch"
            control={props.controls?.pitch ?? null}
            value={props.pitch ?? ""}
            onChange={props.onPitchChange}
          />

          {props.controls?.background ? (
            <ToolbarField label="Background">
              <select
                className="select"
                value={props.background}
                onChange={(e) => props.onBackgroundChange(e.target.value)}
              >
                {props.controls.background.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          {props.controls?.safetyTolerance?.kind === "enum" ? (
            <ToolbarField label="Safety">
              <select
                className="select"
                aria-label="Safety tolerance"
                title="Safety tolerance. 0 is strictest."
                value={
                  props.controls.safetyTolerance.values.includes(props.safetyTolerance ?? "")
                    ? props.safetyTolerance
                    : (props.controls.safetyTolerance.defaultValue ??
                      props.controls.safetyTolerance.values[props.controls.safetyTolerance.values.length - 1] ??
                      "")
                }
                onChange={(e) => props.onSafetyToleranceChange?.(e.target.value)}
              >
                {props.controls.safetyTolerance.values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : (
            <RangeField
              label="Safety"
              control={
                props.controls?.safetyTolerance?.kind === "int" ? props.controls.safetyTolerance : null
              }
              value={props.safetyTolerance ?? ""}
              onChange={props.onSafetyToleranceChange}
            />
          )}

          {props.controls?.safetyChecker ? (
            <ToolbarField label="Checker">
              <select
                className="select"
                aria-label="Safety checker"
                title="Safety checker. Off leaves it disabled."
                value={props.safetyCheckerOn ? "on" : "off"}
                onChange={(e) => props.onSafetyCheckerChange?.(e.target.value === "on")}
              >
                <option value="off">Off</option>
                <option value="on">On</option>
              </select>
            </ToolbarField>
          ) : null}

          {props.controls?.moderation ? (
            <ToolbarField label="Moderation">
              <select
                className="select"
                aria-label="Moderation"
                title="Content moderation. The least restrictive value is selected."
                value={
                  props.controls.moderation.values.includes(props.moderation ?? "")
                    ? props.moderation
                    : props.controls.moderation.defaultValue
                }
                onChange={(e) => props.onModerationChange?.(e.target.value)}
              >
                {props.controls.moderation.values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </ToolbarField>
          ) : null}

          {props.voice != null && props.onVoiceChange ? (
            <ToolbarField label="Voice">
              <input
                className="field"
                type="text"
                placeholder="default"
                aria-label="Voice"
                value={props.voice}
                onChange={(e) => props.onVoiceChange?.(e.target.value)}
                style={{ width: 120 }}
              />
            </ToolbarField>
          ) : null}

          {props.audioLength != null && props.onAudioLengthChange ? (
            <ToolbarField label="Length (s)">
              <input
                className="field"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                placeholder="default"
                aria-label="Length in seconds"
                value={props.audioLength}
                onChange={(e) => props.onAudioLengthChange?.(e.target.value)}
                style={{ width: 72 }}
              />
            </ToolbarField>
          ) : null}

          {props.controls?.seed !== false ? (
            <ToolbarField label="Seed">
              <input
                className="field"
                type="text"
                inputMode="numeric"
                placeholder="optional"
                value={props.seed}
                onChange={(e) => props.onSeedChange(e.target.value)}
                style={{ width: 88 }}
              />
            </ToolbarField>
          ) : null}

          {props.controls?.generateAudio ? (
            <label className="ghost-btn audio-toggle">
              <input
                type="checkbox"
                checked={props.generateAudio}
                onChange={(e) => props.onGenerateAudioChange(e.target.checked)}
              />
              Audio
            </label>
          ) : null}

          {props.controls?.draft ? (
            <label className="ghost-btn audio-toggle" title="Preview this shot at 480p, then render it at 1080p">
              <input
                type="checkbox"
                checked={props.draft === true}
                onChange={(e) => props.onDraftChange?.(e.target.checked)}
              />
              480p draft
            </label>
          ) : null}

          {props.showLastFrame ? (
            <label className="ghost-btn audio-toggle">
              <input
                type="checkbox"
                checked={props.getLastFrame === true}
                onChange={(e) => props.onGetLastFrameChange?.(e.target.checked)}
              />
              Get last frame
            </label>
          ) : null}

          {props.controls?.multiPrompt && (props.shots ?? []).length < 5 ? (
            <button
              type="button"
              className="ghost-btn"
              title="Add another shot. Each shot has its own prompt and duration."
              onClick={() =>
                props.onShotsChange?.([
                  ...(props.shots ?? []),
                  { prompt: "", duration: props.duration || "5" },
                ])
              }
            >
              Add shot
            </button>
          ) : null}
          </>
          ) : null}
          </div>
        </details>
        </div>

        {props.generateBlock ? (
          <p className="composer-hint composer-block" role="alert">
            {props.generateBlock}
          </p>
        ) : null}
        {props.nameNotice ? <p className="composer-hint">{props.nameNotice}</p> : null}
        {quoteNotes.length > 0 ? (
          <p className="composer-hint provider-quote-note">May differ on {providerName}: {quoteNotes.join(". ")}.</p>
        ) : null}
        {framesOnly && imageCount === 0 ? <p className="composer-hint">Add a first frame.</p> : null}
        {!framesOnly && slotRequired(props.controls, "image", props.mode) ? (
          <p className="composer-hint">This model needs at least one reference image.</p>
        ) : null}
        {slotRequired(props.controls, "video", props.mode) && !taskHint ? (
          <p className="composer-hint">This model needs a reference video.</p>
        ) : null}
        {taskHint ? <p className="composer-hint">{taskHint}</p> : null}
        {props.mode === "chat" && props.models.length === 0 ? (
          <p className="composer-hint">No chat models in the catalog yet.</p>
        ) : null}
        {props.mode !== "chat" && (props.controls?.draft || props.controls?.multiPrompt) ? (
          <div className="composer-guide">
            {props.controls?.draft ? (
              <section>
                <h3>Draft mode</h3>
                <ol>
                  <li>Check 480p draft, then generate. The preview is 480p.</li>
                  <li>When it finishes, press Render 1080p on the result. That re-makes the same shot.</li>
                  <li>The preview stays available for 7 days. The 1080p job does not need the prompt again.</li>
                </ol>
              </section>
            ) : null}
            {props.controls?.multiPrompt ? (
              <section>
                <h3>Multi-shot</h3>
                <ol>
                  <li>Write shot 1 in the box above.</li>
                  <li>Press Add shot for each following shot. Give each one a prompt and a duration.</li>
                  <li>Generate sends the shots together as one video.</li>
                </ol>
              </section>
            ) : null}
          </div>
        ) : null}
        {props.mode === "chat" ? (
          <div className="composer-guide">
            <section>
              <h3>Chat</h3>
              <ol>
                <li>Choose a chat model.</li>
                <li>Write a question. Drop an image or a PDF, 24MB or smaller, if the model should look at it.</li>
                <li>Send. This thread stays here until you press New.</li>
              </ol>
            </section>
          </div>
        ) : null}
        <div className="builder-foot">
          {props.mode !== "chat" && priceLabel ? (
            <span className="builder-cost">Estimated {priceLabel}</span>
          ) : null}
          {props.creditMeter}
          <button
            type="button"
            className="primary-btn"
            disabled={!props.canGenerate || props.busy || Boolean(props.generateBlock)}
            onClick={props.onGenerate}
            title={props.generateBlock ?? "⌘↵"}
            aria-label={
              props.mode === "chat"
                ? "Send, Command Enter"
                : props.generateBlock
                  ? props.generateBlock
                  : props.busy
                    ? "Queuing generation"
                    : `Generate${nameOnButton ? ` on ${providerName}` : ""}${
                        priceLabel ? `, estimated ${priceLabel}` : ""
                      }, Command Enter`
            }
          >
            {props.busy ? (
              <Loader size="sm" label={props.mode === "chat" ? "Sending…" : "Queuing…"} />
            ) : (
              <>
                {props.mode === "chat" ? "Send" : "Generate"}
                {nameOnButton ? <span className="primary-btn-provider">· {providerName}</span> : null}
                {props.mode !== "chat" && priceLabel ? (
                  <span className="primary-btn-cost">
                    {nameOnButton ? "· " : ""}
                    {priceLabel}
                  </span>
                ) : null}
                <span className="primary-btn-shortcut" aria-hidden>
                  <kbd>⌘</kbd>
                  <kbd>↵</kbd>
                </span>
              </>
            )}
          </button>
        </div>
        {dragging ? (
          <div className="prompt-drop-overlay" aria-hidden>
            {dropPhrase ? `Drop ${dropPhrase}` : "Choose a model that accepts this file"}
          </div>
        ) : null}
      </div>
      </div>
      {hoveredMention
        ? createPortal(
            <div
              ref={hoverTipRef}
              className="mention-hover"
              style={{
                left: hoverPos?.left ?? 0,
                top: hoverPos?.top ?? 0,
                visibility: hoverPos ? "visible" : "hidden",
              }}
              role="tooltip"
            >
              {hoveredMention.kind === "note" ? (
                <p className="mention-hover-note">{hoveredMention.preview}</p>
              ) : hoveredMention.kind === "audio" ? (
                hoveredMention.preview ? (
                  <audio src={hoveredMention.preview} controls preload="metadata" />
                ) : (
                  <span className="pill">AUD</span>
                )
              ) : hoveredMention.kind === "video" ? (
                <video
                  src={hoveredMention.preview}
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedData={(event) => {
                    event.currentTarget.pause();
                    setHoverLayout((n) => n + 1);
                  }}
                />
              ) : (
                <img
                  src={hoveredMention.preview}
                  alt=""
                  onLoad={() => setHoverLayout((n) => n + 1)}
                />
              )}
              <span>{hoveredMention.name}</span>
              <span>{hoveredMention.token}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
