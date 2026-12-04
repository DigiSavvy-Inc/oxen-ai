type PlaybackNode = {
  paused: boolean;
  play: () => Promise<void>;
  pause: () => void;
};

/** How the opened clip sits in the square. A square or landscape clip is wide. */
export function enlargedClipFit(ratio: number | null): "wide" | "tall" | "pending" {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return "pending";
  return ratio < 1 ? "tall" : "wide";
}

/** Play a paused enlarged clip. Pause it when it is already running. */
export function togglePlayback(node: PlaybackNode): void {
  if (node.paused) {
    void node.play().catch(() => {});
    return;
  }
  node.pause();
}

/** 0 at the left edge of the track, 1 at the right. A miss sits on the nearer end. */
export function seekRatio(clientX: number, left: number, width: number): number {
  if (!(width > 0) || !Number.isFinite(clientX) || !Number.isFinite(left)) return 0;
  return Math.min(1, Math.max(0, (clientX - left) / width));
}

/** Seconds for a point on the track. Unknown or empty clips do not seek. */
export function seekTime(duration: number, ratio: number): number | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(ratio)) return null;
  return Math.min(1, Math.max(0, ratio)) * duration;
}

type SeekNode = {
  duration: number;
  currentTime: number;
};

/** Move the playhead to the track position. Returns false when the clip has no length yet. */
export function seekVideo(node: SeekNode, clientX: number, left: number, width: number): boolean {
  const time = seekTime(node.duration, seekRatio(clientX, left, width));
  if (time == null) return false;
  node.currentTime = time;
  return true;
}

/** Quiet clock text, m:ss. */
export function clipTimeLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const remain = total % 60;
  return `${minutes}:${remain.toString().padStart(2, "0")}`;
}

type FullscreenPlayer = {
  requestFullscreen?: () => Promise<void>;
};

type FullscreenScreen = {
  fullscreenElement: unknown;
  exitFullscreen?: () => Promise<void>;
};

/** Enter full screen on the player, or leave when that player is already the full-screen element. */
export function togglePlayerFullscreen(player: FullscreenPlayer | null, screen: FullscreenScreen): void {
  if (!player) return;
  const run = screen.fullscreenElement === player ? screen.exitFullscreen?.() : player.requestFullscreen?.();
  if (run && typeof run.catch === "function") void run.catch(() => {});
}
