import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_VIDEO_THUMB_SECONDS } from "../../worker/video-thumb";
import { cachedVideoStill, captureVideoStill } from "./video-still";

export const VideoThumbSecondsContext = createContext(DEFAULT_VIDEO_THUMB_SECONDS);

/**
 * The gallery still for one clip, at the Library → Video still time.
 * A missing file, or a capture that has not finished, is null. Callers keep the play glyph.
 */
export function useCapturedVideoStill(src: string | null): string | null {
  const seconds = useContext(VideoThumbSecondsContext);
  const nextKey = src ? `${seconds}\n${src}` : "";
  const [key, setKey] = useState(nextKey);
  const [url, setUrl] = useState<string | null>(() => (src ? cachedVideoStill(src, seconds) : null));
  if (key !== nextKey) {
    setKey(nextKey);
    setUrl(src ? cachedVideoStill(src, seconds) : null);
  }

  useEffect(() => {
    if (!src) return;
    const controller = new AbortController();
    void captureVideoStill(src, seconds, controller.signal).then((found) => {
      if (!controller.signal.aborted) setUrl(found);
    });
    return () => controller.abort();
  }, [src, seconds]);

  if (key !== nextKey) return src ? cachedVideoStill(src, seconds) : null;
  return url;
}
