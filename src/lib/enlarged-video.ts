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
