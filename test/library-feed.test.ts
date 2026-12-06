import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Sidebar } from "../src/components/Sidebar";
import type { Generation } from "../src/lib/api";
import { groupGenerationBatches } from "../src/lib/batches";
import { groupBatchesByDay } from "../src/lib/library-days";
import {
  EMPTY_LIBRARY_FEED,
  appendLibraryPage,
  feedWithFirstPage,
  feedWithPage,
  libraryHasMore,
} from "../src/lib/library-feed";

function gen(partial: Partial<Generation> & Pick<Generation, "id">): Generation {
  return {
    oxenGenerationId: partial.id,
    mode: "text-to-image",
    model: "flux",
    prompt: "ox",
    status: "succeeded",
    mediaType: "image",
    resultUrl: `https://studio.example/${partial.id}.png`,
    resultKey: `u/1/${partial.id}.png`,
    errorMessage: null,
    batchId: partial.id,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

const at = (day: number, hour: number) => Math.floor(new Date(2026, 11, day, hour).getTime() / 1000);
const now = new Date(2026, 11, 6, 20, 0);
const ids = (rows: Generation[]) => rows.map((row) => row.id);

describe("Library continuous loading (#116)", () => {
  it("appends a page that starts partway through a day to that day's group, with one heading", () => {
    // Page 1 ends on the morning of the 6th; page 2 starts on the 6th and runs into the 5th.
    const page1 = [gen({ id: "a", createdAt: at(6, 18) }), gen({ id: "b", createdAt: at(6, 9) })];
    const page2 = [gen({ id: "c", createdAt: at(6, 8) }), gen({ id: "d", createdAt: at(5, 22) })];
    let feed = feedWithPage(EMPTY_LIBRARY_FEED, 1, page1, 4);
    feed = feedWithPage(feed, 2, page2, 4);
    const days = groupBatchesByDay(groupGenerationBatches(feed.items), now);
    expect(days.map((day) => day.label)).toEqual(["Today", "Yesterday"]);
    expect(days[0].batches.map((batch) => batch.id)).toEqual(["a", "b", "c"]);
    expect(days[1].batches.map((batch) => batch.id)).toEqual(["d"]);
  });

  it("does not repeat a run a new run pushed onto the next page", () => {
    const loaded = [gen({ id: "a" }), gen({ id: "b" })];
    expect(ids(appendLibraryPage(loaded, [gen({ id: "b" }), gen({ id: "c" })]))).toEqual(["a", "b", "c"]);
    expect(appendLibraryPage(loaded, [gen({ id: "b" })])).toBe(loaded);
  });

  it("stops at the last page, and asks for nothing before page 1 is in", () => {
    expect(libraryHasMore(EMPTY_LIBRARY_FEED, 2)).toBe(false);
    const first = feedWithPage(EMPTY_LIBRARY_FEED, 1, [gen({ id: "a" }), gen({ id: "b" })], 5);
    expect(first.next).toBe(2);
    expect(libraryHasMore(first, 2)).toBe(true);
    const second = feedWithPage(first, 2, [gen({ id: "c" }), gen({ id: "d" })], 5);
    expect(libraryHasMore(second, 2)).toBe(true);
    const last = feedWithPage(second, 3, [gen({ id: "e" })], 5);
    expect(ids(last.items)).toEqual(["a", "b", "c", "d", "e"]);
    expect(libraryHasMore(last, 2)).toBe(false);
    // Exactly full pages: the page that reaches the total is the last one.
    expect(libraryHasMore(feedWithPage(EMPTY_LIBRARY_FEED, 1, [gen({ id: "a" }), gen({ id: "b" })], 2), 2)).toBe(
      false,
    );
  });

  it("keeps the loaded pages when page 1 is unchanged after a delete further down, and reads on from the gap", () => {
    const rows = ["a", "b", "c", "d", "e", "f"].map((id) => gen({ id }));
    let feed = feedWithPage(EMPTY_LIBRARY_FEED, 1, rows.slice(0, 2), 6);
    feed = feedWithPage(feed, 2, rows.slice(2, 4), 6);
    // "c" is deleted: the tiles drop it, and the server's page 2 now starts at "d".
    feed = { ...feed, items: feed.items.filter((row) => row.id !== "c") };
    const fresh = gen({ id: "a", status: "succeeded", updatedAt: 9 });
    const after = feedWithFirstPage(feed, [fresh, gen({ id: "b" })], 5, 2);
    expect(ids(after.items)).toEqual(["a", "b", "d"]);
    expect(after.items[0]).toBe(fresh);
    // Three runs loaded: page 2 holds "d" and "e", so "e" is not skipped.
    expect(after.next).toBe(2);
    expect(ids(feedWithPage(after, after.next, [gen({ id: "d" }), gen({ id: "e" })], 5).items)).toEqual([
      "a",
      "b",
      "d",
      "e",
    ]);
  });

  it("starts the list over when page 1 now holds something else (a new run, or a delete on it)", () => {
    let feed = feedWithPage(EMPTY_LIBRARY_FEED, 1, [gen({ id: "a" }), gen({ id: "b" })], 4);
    feed = feedWithPage(feed, 2, [gen({ id: "c" }), gen({ id: "d" })], 4);
    const after = feedWithFirstPage(feed, [gen({ id: "new" }), gen({ id: "a" })], 5, 2);
    expect(ids(after.items)).toEqual(["new", "a"]);
    expect(after.next).toBe(2);
    expect(after.total).toBe(5);
  });
});

describe("the Library grid's end (#116)", () => {
  const base = {
    generations: [gen({ id: "g1", createdAt: at(6, 9) })],
    selectedId: null,
    onSelect: () => undefined,
    tagInput: "",
    appliedTag: "",
    allTags: [],
    onTagInput: () => undefined,
    createGalleryOpen: false,
    galleryName: "",
    galleryCaption: "",
    galleryHandle: "",
    galleryTake: 1,
    onGalleryNameChange: () => undefined,
    onGalleryCaptionChange: () => undefined,
    onGalleryHandleChange: () => undefined,
    onGalleryTakeChange: () => undefined,
    onGalleryLabelChange: () => undefined,
    onGalleryNoteChange: () => undefined,
    onGallerySetNote: () => undefined,
    galleryItems: [],
    gallerySaving: false,
    galleryAdding: false,
    galleryStatus: null,
    onGalleryAddFiles: () => undefined,
    onGalleryImportInto: () => undefined,
    onGalleryRemove: () => undefined,
    onCreateGallery: () => undefined,
    onCreateGalleryClose: () => undefined,
    onCreateGallerySave: () => undefined,
    onToggleHistory: () => undefined,
    onDropHistoryMedia: () => undefined,
    galleryAccept: "image/*",
    galleryDropLabel: "Drop images",
    gallerySummaries: [],
    galleryId: null,
    onGalleryOpen: () => undefined,
    onManageGallerySave: () => undefined,
    onGalleryAttach: () => undefined,
    gallerySkipped: [],
    onGalleryRoleChange: () => undefined,
    onGalleryFeature: () => undefined,
    onGalleryReorder: () => undefined,
    onGalleryTileDrag: () => undefined,
    onGalleryDelete: () => undefined,
    onGalleryRename: () => undefined,
    onGalleryDeleteSelected: async () => true,
    onGalleryDeleteFiles: async () => true,
    onGalleryPlace: async () => true,
    onHistoryAddToGallery: async () => ({ tone: "ok", text: "" }),
    onHistoryCreateGallery: async () => ({ tone: "ok", text: "" }),
    slotChoices: [],
    onAddToSlot: async () => ({ tone: "ok", text: "" }),
    onCreateSlot: async () => ({ tone: "ok", text: "" }),
    managingGallery: false,
    onManagingGallery: () => undefined,
    pane: "history",
    onPaneChange: () => undefined,
    onDownloadAll: () => undefined,
  } as unknown as ComponentProps<typeof Sidebar>;
  const render = (props: Partial<ComponentProps<typeof Sidebar>>) =>
    renderToStaticMarkup(createElement(Sidebar, { ...base, ...props }));

  it("says That’s everything under the last page, with no pager", () => {
    const html = render({ hasMore: false });
    expect(html).toContain("That’s everything");
    expect(html).not.toContain("history-pager");
    expect(html).toContain(">Select loaded<");
    expect(html).toContain(">Download all<");
  });

  it("shows the loader while a page loads, and Download loaded while more wait", () => {
    const html = render({ hasMore: true, loadingMore: true });
    expect(html).toContain("Loading more…");
    expect(html).not.toContain("That’s everything");
    expect(html).toContain(">Download loaded<");
  });

  it("offers Retry when a page fails, keeping the loaded tiles", () => {
    const html = render({ hasMore: true, loadMoreFailed: true });
    expect(html).toMatch(/Couldn’t load more\.[\s\S]*<button type="button" class="ghost-btn">Retry<\/button>/);
    expect(html).toContain('data-batch-id="g1"');
  });
});
