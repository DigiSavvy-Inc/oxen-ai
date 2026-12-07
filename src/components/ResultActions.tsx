import type { GallerySummary, Generation } from "../lib/api";
import { completedMedia, downloadAllMedia, downloadFilename, downloadMedia } from "../lib/download";
import {
  historyItemsForGallery,
  type HistoryGalleryItem,
  type HistoryGalleryNotice,
} from "../lib/gallery-history";
import type { DeleteScope } from "../lib/media-delete";
import { elsewhereLabel } from "../lib/providers";
import { DeleteMenu } from "./DeleteMenu";
import { DownloadButton } from "./DownloadButton";
import { HistoryGalleryActions } from "./HistoryGalleryActions";

/** The row under the result. It shows only once the result on the canvas has a finished file. */
export function ResultActions({
  generation,
  variants,
  summaries,
  onAddToGallery,
  onCreateGallery,
  onDelete,
  attached = false,
  attachSupported = false,
  onAttach,
}: {
  generation: Generation;
  variants: Generation[];
  summaries: GallerySummary[];
  onAddToGallery: (galleryId: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  onCreateGallery: (name: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  /** The result's one Delete control. The frame header keeps it only while there is no finished file. */
  onDelete?: (id: string, scope: DeleteScope) => void;
  /** The shown output is already a reference on the composer. */
  attached?: boolean;
  /** The current model takes this kind of file as a reference. */
  attachSupported?: boolean;
  /** Add the shown output to the composer's references, as the Library does. */
  onAttach?: (generation: Generation) => void;
}) {
  if (generation.status !== "succeeded" || !generation.resultUrl) return null;
  const readyVariants = completedMedia(variants);
  const kind = generation.mediaType === "video" ? "videos" : generation.mediaType === "audio" ? "audio" : "images";

  return (
    <div className="result-actions" role="group" aria-label="Result actions">
      {/* Slots for #99. */}
      <button type="button" className="result-action" disabled title="Coming with #99">
        Extend
      </button>
      <button type="button" className="result-action" disabled title="Coming with #99">
        Edit
      </button>
      <HistoryGalleryActions
        items={historyItemsForGallery([generation])}
        summaries={summaries}
        onAdd={onAddToGallery}
        onCreate={onCreateGallery}
      />
      {onAttach ? (
        <button
          type="button"
          className="result-action"
          disabled={attached || !attachSupported}
          title={
            attached
              ? "Already attached"
              : attachSupported
                ? "Attach as a reference"
                : `This model doesn't accept ${kind}`
          }
          onClick={() => onAttach(generation)}
        >
          {attached ? "Attached" : "Attach"}
        </button>
      ) : null}
      <div className="result-actions-download">
        <DownloadButton
          label="Download"
          onDownload={() => void downloadMedia(generation.resultUrl ?? "", downloadFilename(generation))}
        />
        {readyVariants.length > 1 ? (
          <DownloadButton
            className="media-download-all"
            caption="All"
            label={`Download all ${readyVariants.length} completed`}
            onDownload={() => void downloadAllMedia(readyVariants)}
          />
        ) : null}
        {onDelete ? (
          <DeleteMenu
            className="result-action"
            count={1}
            elsewhere={elsewhereLabel([generation])}
            onChoose={(scope) => onDelete(generation.id, scope)}
          />
        ) : null}
      </div>
    </div>
  );
}
