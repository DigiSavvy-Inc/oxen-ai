import { type ReactNode } from "react";
import { shortenFileName } from "../lib/files";
import {
  galleryPreviewIsImage,
  gallerySlotSrc,
  type GalleryThumbSlot,
} from "../lib/gallery-thumbs";
import { useCapturedVideoStill, VideoThumbSecondsContext } from "../lib/use-video-still";

type Props = {
  kind: "image" | "video" | "audio";
  name: string;
  preview: string;
  slot: GalleryThumbSlot;
};

export function VideoThumbSecondsProvider({
  seconds,
  children,
}: {
  seconds: number;
  children: ReactNode;
}) {
  return <VideoThumbSecondsContext.Provider value={seconds}>{children}</VideoThumbSecondsContext.Provider>;
}

export function GalleryThumb({ kind, name, preview, slot }: Props) {
  const image = galleryPreviewIsImage(preview);
  const still = useCapturedVideoStill(kind === "video" && preview && !image ? preview : null);

  if (kind === "audio" || (!image && kind !== "video")) {
    return <span className="gallery-audio">{shortenFileName(name, 12)}</span>;
  }
  if (kind === "video" && !image) {
    if (!still) return <span className="gallery-audio">Video</span>;
    return (
      <span className="gallery-video-still">
        <img src={still} alt="" draggable={false} />
        <VideoMark />
      </span>
    );
  }
  return <img src={gallerySlotSrc(preview, slot)} alt="" draggable={false} loading="lazy" />;
}

function VideoMark() {
  return (
    <span className="gallery-video-mark" aria-hidden="true">
      <svg viewBox="0 0 16 16">
        <path d="M6 4.2v7.6L12.2 8 6 4.2z" fill="currentColor" />
      </svg>
    </span>
  );
}
