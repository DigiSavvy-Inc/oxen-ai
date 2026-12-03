import { useEffect, useState, type CSSProperties, type Ref } from "react";
import { enlargedClipFit } from "../lib/enlarged-video";
import { downscaleStill, videoImagePoster, videoStillSource } from "../lib/video-still";
import { useCapturedVideoStill } from "../lib/use-video-still";

export function VideoPlayMark() {
  return (
    <span className="history-play" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path
          fill="currentColor"
          d="M9.5 7.1a1 1 0 0 1 1.52-.85l7.1 4.4a1 1 0 0 1 0 1.7l-7.1 4.4A1 1 0 0 1 9.5 16V7.1z"
        />
      </svg>
    </span>
  );
}

/**
 * The opened video. The clip keeps its own shape. A soft, small copy of the
 * same still fills the rest of the square. Clicks pass through the still to
 * the preview around this frame.
 */
export function EnlargedVideo({
  src,
  thumbUrl,
  lastFrameUrl,
  videoRef,
}: {
  src: string;
  thumbUrl?: string | null;
  lastFrameUrl?: string | null;
  videoRef?: Ref<HTMLVideoElement>;
}) {
  const poster = videoImagePoster(thumbUrl, lastFrameUrl);
  const captured = useCapturedVideoStill(videoStillSource("video", src, poster));
  const still = poster || captured;
  const [playing, setPlaying] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);
  const [washKey, setWashKey] = useState(still ?? "");
  const [wash, setWash] = useState<string | null>(null);
  if ((still ?? "") !== washKey) {
    setWashKey(still ?? "");
    setWash(null);
  }

  useEffect(() => {
    if (!still) return;
    let live = true;
    void downscaleStill(still).then((small) => {
      if (live && small) setWash(small);
    });
    return () => {
      live = false;
    };
  }, [still]);

  function remember(width: number, height: number, trust: boolean) {
    if (!(width > 0 && height > 0)) return;
    setRatio((current) => (trust || current == null ? width / height : current));
  }

  const fit = enlargedClipFit(ratio);
  const frameStyle: CSSProperties | undefined =
    ratio != null ? ({ "--clip-ratio": String(ratio) } as CSSProperties) : undefined;
  const shownWash = wash || still;

  return (
    <div
      className={`history-video-stage${playing ? " is-playing" : ""}${fit === "pending" ? "" : " is-sized"}${
        fit === "tall" ? " is-tall" : ""
      }`}
      style={frameStyle}
    >
      {shownWash ? (
        <img
          className="history-video-wash"
          src={shownWash}
          alt=""
          aria-hidden
          draggable={false}
          style={{ pointerEvents: "none" }}
          onLoad={(event) => {
            const img = event.currentTarget;
            remember(img.naturalWidth, img.naturalHeight, false);
          }}
        />
      ) : null}
      {still ? (
        <img
          className="history-video-picture"
          src={still}
          alt=""
          draggable={false}
          style={{ pointerEvents: "none" }}
        />
      ) : null}
      <video
        ref={videoRef}
        className="history-video-fit"
        src={src}
        poster={still || undefined}
        playsInline
        preload="metadata"
        draggable={false}
        style={{ pointerEvents: "none" }}
        onLoadedMetadata={(event) => {
          const node = event.currentTarget;
          remember(node.videoWidth, node.videoHeight, true);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {playing ? null : <VideoPlayMark />}
    </div>
  );
}
