import type { Generation } from "./api";
import { groupGenerationBatches } from "./batches";

/**
 * The Library's continuous list (#116): every page loaded so far, the next page to ask for, and the
 * server's run count. Pages count runs, not outputs, so a run never splits across two pages.
 */
export type LibraryFeed = { items: Generation[]; next: number; total: number };

export const EMPTY_LIBRARY_FEED: LibraryFeed = { items: [], next: 1, total: 0 };

/** A later page goes under what is loaded. Rows already listed (a new run pushed them down) are not repeated. */
export function appendLibraryPage(loaded: Generation[], rows: Generation[]): Generation[] {
  const seen = new Set(loaded.map((row) => row.id));
  const fresh = rows.filter((row) => !seen.has(row.id));
  return fresh.length > 0 ? [...loaded, ...fresh] : loaded;
}

/** Page `page` arrived: page 1 starts the list over, any later page is appended to it. */
export function feedWithPage(feed: LibraryFeed, page: number, rows: Generation[], total: number): LibraryFeed {
  return {
    items: page <= 1 ? rows : appendLibraryPage(feed.items, rows),
    next: page + 1,
    total,
  };
}

/** False until page 1 is in, and once the last page is. */
export function libraryHasMore(feed: LibraryFeed, pageSize: number): boolean {
  return feed.next > 1 && (feed.next - 1) * pageSize < feed.total;
}

/**
 * Page 1 read again after a delete or a new run. When it holds the same runs as the top of the list,
 * the loaded tiles stay (with page 1's fresh rows), and the next page is the one holding the first run
 * not yet listed, so a delete further down cannot skip a run. Otherwise the list starts over from page 1.
 */
export function feedWithFirstPage(
  feed: LibraryFeed,
  rows: Generation[],
  total: number,
  pageSize: number,
): LibraryFeed {
  const top = groupGenerationBatches(rows).map((batch) => batch.id);
  const loaded = groupGenerationBatches(feed.items);
  const same =
    feed.next > 1 && top.length <= loaded.length && top.every((id, index) => loaded[index]?.id === id);
  // A short page 1 is the whole list, so it replaces the loaded tiles outright.
  if (!same || top.length < pageSize) return feedWithPage(feed, 1, rows, total);
  const fresh = new Map(rows.map((row) => [row.id, row]));
  return {
    items: feed.items.map((row) => fresh.get(row.id) ?? row),
    next: Math.max(2, Math.floor(loaded.length / Math.max(1, pageSize)) + 1),
    total,
  };
}
