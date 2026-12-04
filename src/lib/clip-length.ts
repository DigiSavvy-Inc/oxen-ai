/**
 * The length of the clip a video edit model changes (#100). VideoRouter prices an edit by the
 * clip's seconds; without `video_secs` it prices the model's longest clip and says so. Studio
 * measures the clip in the browser and sends whole seconds rounded up, so a quote is never lower
 * than what the clip can be charged.
 */

type ClipNode = {
  preload: string;
  muted: boolean;
  src: string;
  duration: number;
  onloadedmetadata: ((event: Event) => unknown) | null;
  onerror: OnErrorEventHandler;
  removeAttribute: (name: string) => void;
  load: () => void;
};

/** Seconds to send for a measured length, or nothing when the length is unknown. */
export function clipSecsToSend(seconds: number | null | undefined): number | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.ceil(seconds);
}

/** The clip an edit model changes: the one video sent with the job, when the model is an edit model. */
export function editClip<T extends { kind: string }>(sourceVideo: boolean | undefined, sent: T[]): T | null {
  if (!sourceVideo) return null;
  return sent.find((item) => item.kind === "video") ?? null;
}

/**
 * The `video_secs` field for a quote or a job: set only for an edit model whose clip has been
 * measured. `lengths` is keyed by the clip's preview URL.
 */
export function editClipSecsField<T extends { kind: string; preview: string }>(
  sourceVideo: boolean | undefined,
  sent: T[],
  lengths: Record<string, number>,
): { video_secs?: number } {
  const clip = editClip(sourceVideo, sent);
  const secs = clip ? clipSecsToSend(lengths[clip.preview]) : undefined;
  return secs != null ? { video_secs: secs } : {};
}

/** Reads a clip's length from its metadata. Null when the browser cannot read it. */
export function measureClipSeconds(
  src: string,
  createNode: () => ClipNode = () => document.createElement("video"),
): Promise<number | null> {
  return new Promise((resolve) => {
    const node = createNode();
    const finish = (value: number | null) => {
      node.onloadedmetadata = null;
      node.onerror = null;
      node.removeAttribute("src");
      node.load();
      resolve(value);
    };
    node.preload = "metadata";
    node.muted = true;
    node.onloadedmetadata = () => {
      const seconds = node.duration;
      finish(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    };
    node.onerror = () => finish(null);
    node.src = src;
  });
}
