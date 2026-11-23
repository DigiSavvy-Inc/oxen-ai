import type { GalleryKind, StoredGallery, StoredGalleryItem } from "./galleries";
import { itemsForGalleries, listGalleries } from "./galleries";
import { DEFAULT_HISTORY_PAGE_SIZE } from "./history-page-size";
import { displayStoredMediaUrl } from "./media";
import { ensureDefaultProfile } from "./profiles";
import { acceptProviderId } from "./providers/types";
import type { Env } from "./types";

export type GalleryPreviewJson = {
  kind: GalleryKind;
  name: string;
  thumbUrl: string | null;
  mediaUrl: string | null;
};

export type GalleryMentionItemJson = {
  key: string;
  kind: GalleryKind;
  name: string;
  role: string | null;
  label: string | null;
  /** For people. The prompt planner does not read this. */
  note: string | null;
  thumbUrl: string | null;
};

export type GalleryCardJson = {
  id: string;
  name: string;
  handle: string;
  takeCount: number;
  caption: string | null;
  updatedAt: number;
  /** The collection this gallery is filed in, or null. The client groups cards by it. */
  collectionId: string | null;
  count: number;
  previews: GalleryPreviewJson[];
  items: GalleryMentionItemJson[];
};

/** Thumbs on each gallery card. Same count as a history page. */
export const GALLERY_LISTING_PREVIEW_COUNT = DEFAULT_HISTORY_PAGE_SIZE;
const PREVIEW_COUNT = GALLERY_LISTING_PREVIEW_COUNT;
const THUMB_CHUNK = 40;

export async function thumbKeyByResult(
  db: D1Database,
  userId: string,
  keys: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(keys.filter(Boolean))];
  for (let offset = 0; offset < unique.length; offset += THUMB_CHUNK) {
    const chunk = unique.slice(offset, offset + THUMB_CHUNK);
    if (chunk.length === 0) continue;
    try {
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await db
        .prepare(
          `SELECT result_key, thumb_key FROM generations
           WHERE user_id = ? AND result_key IN (${placeholders})
             AND thumb_key IS NOT NULL AND TRIM(thumb_key) != ''`,
        )
        .bind(userId, ...chunk)
        .all<{ result_key: string; thumb_key: string }>();
      for (const row of results ?? []) {
        if (row.result_key && row.thumb_key && !map.has(row.result_key)) {
          map.set(row.result_key, row.thumb_key);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!message.includes("no such column") && !message.includes("no such table")) throw err;
    }
  }
  return map;
}

/**
 * Which provider made each file, for files a provider other than Oxen made. Oxen files and dropped
 * files are left out. Empty while migration 0035 is not applied (every row is then Oxen's).
 */
export async function providerByResult(
  db: D1Database,
  userId: string,
  keys: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(keys.filter(Boolean))];
  for (let offset = 0; offset < unique.length; offset += THUMB_CHUNK) {
    const chunk = unique.slice(offset, offset + THUMB_CHUNK);
    try {
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await db
        .prepare(
          `SELECT result_key, provider FROM generations
           WHERE user_id = ? AND result_key IN (${placeholders}) AND provider != 'oxen'`,
        )
        .bind(userId, ...chunk)
        .all<{ result_key: string; provider: string }>();
      for (const row of results ?? []) {
        const id = acceptProviderId(row.provider);
        if (row.result_key && id && id !== "oxen") map.set(row.result_key, id);
      }
    } catch (err) {
      // Before migration 0035 there is no provider column, and every file is Oxen's.
      const message = err instanceof Error ? err.message : String(err);
      if (!/no such (table|column)/i.test(message)) throw err;
      return map;
    }
  }
  return map;
}

export async function previewFor(
  env: Env,
  item: Pick<StoredGalleryItem, "kind" | "name" | "key">,
  thumbs: Map<string, string>,
): Promise<GalleryPreviewJson> {
  const thumbKey = thumbs.get(item.key) ?? null;
  const previewKey = item.kind === "image" ? thumbKey || item.key : thumbKey;
  const thumbUrl = previewKey ? await displayStoredMediaUrl(env, previewKey, null) : null;
  const mediaUrl =
    item.kind === "video" && !thumbUrl ? await displayStoredMediaUrl(env, item.key, null) : null;
  return { kind: item.kind, name: item.name, thumbUrl, mediaUrl };
}

export async function presentGallery(
  env: Env,
  userId: string,
  gallery: StoredGallery,
): Promise<{
  id: string;
  name: string;
  handle: string;
  takeCount: number;
  caption: string | null;
  updatedAt: number;
  items: Array<StoredGalleryItem & { url: string; thumbUrl: string | null; provider?: string }>;
}> {
  const keys = gallery.items.map((item) => item.key);
  const thumbs = await thumbKeyByResult(env.DB, userId, keys);
  // So the Delete menu for a file another provider made never mentions Oxen.
  const providers = await providerByResult(env.DB, userId, keys);
  const items = await Promise.all(
    gallery.items.map(async (item) => {
      const preview = await previewFor(env, item, thumbs);
      const provider = providers.get(item.key);
      return {
        ...item,
        url: (await displayStoredMediaUrl(env, item.key, null)) ?? "",
        thumbUrl: preview.thumbUrl,
        ...(provider ? { provider } : {}),
      };
    }),
  );
  return {
    id: gallery.id,
    name: gallery.name,
    handle: gallery.handle,
    takeCount: gallery.takeCount,
    caption: gallery.caption,
    updatedAt: gallery.updatedAt,
    items,
  };
}

export async function presentGalleryList(
  env: Env,
  userId: string,
  query: string,
  /** Defaults to the account's active profile. */
  profile?: string | null,
): Promise<GalleryCardJson[]> {
  const profileId = profile === undefined ? await ensureDefaultProfile(env.DB, userId) : profile;
  const galleries = await listGalleries(env.DB, userId, query, profileId);
  // One read for the whole profile. Opening a query per gallery, all at once, is what
  // made the list fail once someone had more galleries than D1 will run together.
  const itemsById = await itemsForGalleries(
    env.DB,
    userId,
    galleries.map((gallery) => gallery.id),
  );
  const loaded = galleries.map((gallery) => ({ gallery, items: itemsById.get(gallery.id) ?? [] }));
  const thumbs = await thumbKeyByResult(
    env.DB,
    userId,
    loaded.flatMap((entry) => entry.items.slice(0, PREVIEW_COUNT).map((item) => item.key)),
  );
  return Promise.all(
    loaded.map(async ({ gallery, items }) => {
      const previews = await Promise.all(
        items.slice(0, PREVIEW_COUNT).map((item) => previewFor(env, item, thumbs)),
      );
      return {
        id: gallery.id,
        name: gallery.name,
        handle: gallery.handle,
        takeCount: gallery.takeCount,
        caption: gallery.caption,
        updatedAt: gallery.updatedAt,
        collectionId: gallery.collectionId,
        count: items.length,
        previews,
        items: items.map((item, index) => ({
          key: item.key,
          kind: item.kind,
          name: item.name,
          role: item.role,
          label: item.label,
          note: item.note ?? null,
          thumbUrl: previews[index]?.thumbUrl ?? null,
        })),
      };
    }),
  );
}
