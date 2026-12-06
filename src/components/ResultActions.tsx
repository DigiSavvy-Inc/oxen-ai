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
}: {
  generation: Generation;
  variants: Generation[];
  summaries: GallerySummary[];
  onAddToGallery: (galleryId: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  onCreateGallery: (name: string, items: HistoryGalleryItem[]) => Promise<HistoryGalleryNotice>;
  /** The result's one Delete control. The frame header keeps it only while there is no finished file. */
  onDelete?: (id: string, scope: DeleteScope) => void;
}) {
  if (generation.status !== "succeeded" || !generation.resultUrl) return null;
  const readyVariants = completedMedia(variants);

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
