import type { Provider, ProviderJob, ProviderKind } from "./types";

/**
 * The composer's generate request as a provider-neutral job (#92), for every provider but Oxen.
 * References are still the browser's links here; the route resolves them to signed Studio https
 * URLs before the job is sent. Pure, so the route and the quote share it and tests can reach it.
 */

const VIDEO_MODES = new Set(["text-to-video", "reference-to-video", "video-to-video"]);
const IMAGE_MODES = new Set(["text-to-image", "image-to-image"]);
const VOICE_MAX = 200;
const PROMPT_MAX = 20_000;
/** Most reference files one provider job carries. Studio's own cap, not a model's limit. */
export const PROVIDER_REFS_MAX = 16;

export type ProviderRequestBody = {
  mode?: unknown;
  model?: unknown;
  prompt?: unknown;
  duration?: unknown;
  resolution?: unknown;
  aspect_ratio?: unknown;
  generate_audio?: unknown;
  first_frame?: unknown;
  last_frame?: unknown;
  images?: unknown;
  videos?: unknown;
  audios?: unknown;
  num_generations?: unknown;
  /** A speech model's voice id. */
  voice?: unknown;
  /** Edit or extend the reference video (VideoRouter `task_type`). Auto or missing sends none. */
  omni_reference_task_type?: unknown;
};

export type ParsedProviderJob =
  | { ok: true; mode: string; job: ProviderJob }
  | { ok: false; message: string };

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function links(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, PROVIDER_REFS_MAX);
}

function modeKind(mode: string): ProviderKind | null {
  if (VIDEO_MODES.has(mode)) return "video";
  if (IMAGE_MODES.has(mode)) return "image";
  if (mode === "text-to-audio") return "audio";
  return null;
}

/** Outputs for one press: at least 1, at most what the provider allows. */
export function providerCount(raw: unknown, provider: Pick<Provider, "maxCount">): number {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return 1;
  return Math.min(Math.max(Math.floor(n), 1), provider.maxCount);
}

export function providerJobFromBody(
  body: ProviderRequestBody,
  provider: Pick<Provider, "label" | "kinds" | "maxCount">,
): ParsedProviderJob {
  const mode = text(body.mode);
  const kind = modeKind(mode);
  if (!kind || kind === "chat" || !provider.kinds.includes(kind)) {
    const kinds = provider.kinds.filter((entry) => entry !== "chat");
    return { ok: false, message: `${provider.label} runs ${kinds.join(", ")} modes only` };
  }
  const model = text(body.model);
  if (!model) return { ok: false, message: "model is required" };
  const prompt = text(body.prompt).slice(0, PROMPT_MAX);
  if (!prompt) return { ok: false, message: "prompt is required" };
  const startImageUrl = text(body.first_frame) || undefined;
  const endImageUrl = text(body.last_frame) || undefined;
  if (endImageUrl && !startImageUrl) return { ok: false, message: "A last frame needs a first frame" };
  const images = links(body.images);
  const videos = links(body.videos);
  const audios = links(body.audios);
  if (mode === "video-to-video" && videos.length === 0) {
    return { ok: false, message: "Add a video for this mode" };
  }
  if (mode === "image-to-image" && images.length === 0) {
    return { ok: false, message: "Add an image for this mode" };
  }
  // Only video takes frames, video, and audio files; image takes images; audio is text only.
  const videoOn = kind === "video";
  const imagesOn = kind !== "audio";
  const voice = text(body.voice).slice(0, VOICE_MAX) || undefined;
  const task = text(body.omni_reference_task_type);
  const taskType = videoOn && (task === "edit" || task === "extend") ? task : undefined;
  // VideoRouter takes exactly one video_url for edit and extend: the clip to change or continue.
  if (taskType && videos.length !== 1) {
    return {
      ok: false,
      message: `${taskType === "edit" ? "Edit video" : "Extend video"} needs exactly one reference video`,
    };
  }
  // The host refuses extend with any other reference ("extend only supports reference_video"), and
  // only after the job has queued for minutes; the free estimate accepts it, so stop it here.
  if (taskType === "extend" && (images.length > 0 || audios.length > 0 || startImageUrl)) {
    return { ok: false, message: "Extend video takes only the clip: remove the images and audio" };
  }
  // Auto length: the model picks it. Edit keeps the clip's length, so Auto means nothing there.
  const autoDuration = videoOn && body.duration === "auto" && taskType !== "edit";
  // VideoRouter refuses Auto with any reference video ("send a number of seconds").
  if (autoDuration && videos.length > 0) {
    return { ok: false, message: "Auto length doesn't work with a reference video: pick a length" };
  }
  const rawDuration = typeof body.duration === "string" ? Number(body.duration) : body.duration;
  const durationSecs =
    typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
  return {
    ok: true,
    mode,
    job: {
      model,
      prompt,
      kind,
      durationSecs,
      ...(autoDuration ? { autoDuration: true } : {}),
      resolution: text(body.resolution) || undefined,
      aspectRatio: text(body.aspect_ratio) || undefined,
      generateAudio: typeof body.generate_audio === "boolean" ? body.generate_audio : undefined,
      startImageUrl: videoOn ? startImageUrl : undefined,
      endImageUrl: videoOn ? endImageUrl : undefined,
      images: imagesOn ? images : [],
      videos: videoOn ? videos : [],
      audios: videoOn ? audios : [],
      count: providerCount(body.num_generations, provider),
      ...(kind === "audio" && voice ? { voice } : {}),
      ...(taskType ? { taskType } : {}),
    },
  };
}

/** How many reference files the job carries, frames included. */
export function providerJobRefCount(job: ProviderJob): number {
  return (
    (job.startImageUrl ? 1 : 0) + (job.endImageUrl ? 1 : 0) + job.images.length + job.videos.length + job.audios.length
  );
}

/** What Studio records in params_json for a provider job: settings by the same names Oxen rows use. */
export function providerJobRecord(job: ProviderJob): Record<string, unknown> {
  const record: Record<string, unknown> = { model: job.model, prompt: job.prompt, num_generations: job.count };
  if (job.autoDuration) record.duration = "auto";
  else if (job.durationSecs != null) record.duration = job.durationSecs;
  if (job.resolution) record.resolution = job.resolution;
  if (job.aspectRatio) record.aspect_ratio = job.aspectRatio;
  if (job.generateAudio != null) record.generate_audio = job.generateAudio;
  if (job.startImageUrl) record.start_image_url = job.startImageUrl;
  if (job.endImageUrl) record.end_image_url = job.endImageUrl;
  if (job.images.length > 0) record.input_images = job.images;
  if (job.videos.length > 0) record.input_videos = job.videos;
  if (job.audios.length > 0) record.input_audios = job.audios;
  if (job.voice) record.voice = job.voice;
  if (job.taskType) record.omni_reference_task_type = job.taskType;
  return record;
}
