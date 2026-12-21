import { readFileSync } from "node:fs";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LibraryPeek } from "../src/components/LibraryPeek";
import { Sidebar } from "../src/components/Sidebar";
import type { Generation } from "../src/lib/api";
import { groupGenerationBatches } from "../src/lib/batches";
import { settingsSummary } from "../src/lib/builder";
import { groupBatchesByDay, libraryDayLabel } from "../src/lib/library-days";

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
    batchId: null,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

describe("library days", () => {
  const now = new Date(2026, 11, 6, 9, 0);

  it("labels today, yesterday, then the date, with the year only when it is another year", () => {
    expect(libraryDayLabel(new Date(2026, 11, 6, 0, 5), now)).toBe("Today");
    expect(libraryDayLabel(new Date(2026, 11, 5, 23, 59), now)).toBe("Yesterday");
    expect(libraryDayLabel(new Date(2026, 10, 30, 12), now)).toBe("Mon 30 Nov");
    expect(libraryDayLabel(new Date(2025, 10, 30, 12), now)).toBe("Sun 30 Nov 2025");
    // Yesterday across a month boundary.
    expect(libraryDayLabel(new Date(2026, 10, 30, 8), new Date(2026, 11, 1, 8))).toBe("Yesterday");
  });

  it("groups runs by local day in list order, before the grid lays them out", () => {
    const rows = [
      gen({ id: "a", batchId: "run-1", createdAt: seconds(new Date(2026, 11, 6, 8)) }),
      gen({ id: "b", batchId: "run-1", createdAt: seconds(new Date(2026, 11, 6, 8)) }),
      gen({ id: "c", createdAt: seconds(new Date(2026, 11, 6, 1)) }),
      gen({ id: "d", createdAt: seconds(new Date(2026, 11, 5, 22)) }),
      gen({ id: "e", createdAt: seconds(new Date(2026, 10, 30, 12)) }),
    ];
    const days = groupBatchesByDay(groupGenerationBatches(rows), now);
    expect(days.map((day) => day.label)).toEqual(["Today", "Yesterday", "Mon 30 Nov"]);
    // A run with several outputs stays one run under its day.
    expect(days[0].batches.map((batch) => batch.items.map((item) => item.id))).toEqual([["a", "b"], ["c"]]);
  });
});

describe("settings summary", () => {
  it("reads model, length, aspect and outputs, or asks for a model", () => {
    expect(settingsSummary({ model: "Seedance 2.5", length: "30", aspect: "16:9", outputs: 1 })).toBe(
      "Seedance 2.5 · 30s · 16:9 · 1×",
    );
    expect(settingsSummary({ model: "Seedance 2.5", length: "auto", aspect: "adaptive", outputs: 2 })).toBe(
      "Seedance 2.5 · Auto · adaptive · 2×",
    );
    // An image model has no length.
    expect(settingsSummary({ model: "Flux", length: null, aspect: "1:1", outputs: 4 })).toBe("Flux · 1:1 · 4×");
    expect(settingsSummary({ model: null, length: "30", aspect: "16:9", outputs: 1 })).toBe("Pick a model");
  });
});

describe("the Library page", () => {
  const today = seconds(new Date());
  const item = gen({ id: "g1", createdAt: today, thumbUrl: "https://studio.example/g1.avif" });
  const base: ComponentProps<typeof Sidebar> = {
    logoUrl: "/logo.svg",
    generations: [item],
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
    onHistoryAddToGallery: async () => ({ kind: "error", message: "unused" }) as const,
    onHistoryCreateGallery: async () => ({ kind: "error", message: "unused" }) as const,
    slotChoices: [],
    onAddToSlot: async () => ({ kind: "error", message: "unused" }) as const,
    onCreateSlot: async () => ({ kind: "error", message: "unused" }) as const,
    managingGallery: false,
    onManagingGallery: () => undefined,
    pane: "history",
    onPaneChange: () => undefined,
  } as ComponentProps<typeof Sidebar>;

  it("is a page titled Library, with the tag filter, the media switch, day headings and the detail panel", () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, { ...base, detail: createElement("div", { className: "library-detail" }, "DETAIL") }),
    );
    expect(html).toContain('class="sidebar is-page"');
    expect(html).toContain("<h1>Library</h1>");
    expect(html).toContain('placeholder="Filter by tag"');
    expect(html).toContain('aria-label="Media type"');
    // One grid, no row breaks: the day's first tile carries the date.
    expect(html).toMatch(/<h2 class="history-tile-day">Today<\/h2>/);
    expect(html).not.toContain("history-day-head");
    expect(html).toContain("DETAIL");
    // Provider and model come from this library's rows. With none yet, the lists stay empty.
    expect(html).toContain('aria-label="Provider"');
    expect(html).toContain('aria-label="Model"');
    expect(html).toContain(">All providers<");
    expect(html).toContain(">All models<");
    expect(html).not.toContain("VideoRouter");
    expect(html).not.toMatch(/aria-label="Project"/);
    // Nothing attached yet, so no way back is offered.
    expect(html).not.toContain("Back to Create");
  });

  it("offers only the providers and models already in the library, and narrows models to the provider", () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        ...base,
        providerChoices: ["videorouter", "oxen"],
        modelChoices: [
          { provider: "oxen", id: "flux-pro" },
          { provider: "videorouter", id: "kling-3" },
        ],
        providerFilter: "videorouter",
        modelFilter: "kling-3",
      }),
    );
    expect(html).toContain(">Oxen<");
    expect(html).toContain(">VideoRouter<");
    expect(html).toContain('value="videorouter" selected=""');
    expect(html).toContain(">Kling 3<");
    expect(html).toContain('value="kling-3" selected=""');
    expect(html).not.toContain("Flux Pro");
    const open = renderToStaticMarkup(
      createElement(Sidebar, {
        ...base,
        providerChoices: ["oxen"],
        modelChoices: [
          { provider: "oxen", id: "flux-pro" },
          { provider: "videorouter", id: "kling-3" },
        ],
      }),
    );
    expect(open).toContain(">Flux Pro<");
    expect(open).toContain(">Kling 3<");
    expect(open).not.toContain(">VideoRouter<");
  });

  it("says where Attach went and leads back to Create", () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, { ...base, attachedCount: 2, onBackToCreate: () => undefined }),
    );
    expect(html).toMatch(/Attached 2 ·[\s\S]*<button[^>]*class="library-back"[^>]*>Back to Create<\/button>/);
  });

  it("is the Galleries page too, titled Galleries, without past work's detail panel (#117)", () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        ...base,
        pane: "galleries",
        attachedCount: 1,
        onBackToCreate: () => undefined,
        detail: createElement("div", null, "DETAIL"),
      }),
    );
    expect(html).toContain('class="sidebar is-page"');
    expect(html).toContain("<h1>Galleries</h1>");
    expect(html).toMatch(/Attached 1 ·[\s\S]*>Back to Create<\/button>/);
    expect(html).not.toContain("DETAIL");
  });

  it("offers the Builder toggle in the page header, pressed only while the builder shows", () => {
    const off = renderToStaticMarkup(createElement(Sidebar, { ...base, onBuilderToggle: () => undefined }));
    expect(off).toMatch(/<button type="button" class="ghost-btn page-builder-toggle" aria-pressed="false">Builder<\/button>/);
    const on = renderToStaticMarkup(
      createElement(Sidebar, { ...base, pane: "galleries", builderShown: true, onBuilderToggle: () => undefined }),
    );
    expect(on).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Builder<\/button>/);
    // Without a handler there is no page to sit beside, so no toggle.
    expect(renderToStaticMarkup(createElement(Sidebar, base))).not.toContain(">Builder<");
  });

  it("keeps Create gallery on the Galleries page, showing past work to pick from (#117)", () => {
    const html = renderToStaticMarkup(createElement(Sidebar, { ...base, pane: "galleries", createGalleryOpen: true }));
    expect(html).toContain("<h1>Galleries</h1>");
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Galleries<\/button>/);
    expect(html).toContain('placeholder="Filter by tag"');
    const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
    const create = sidebar.slice(sidebar.indexOf('aria-controls="create-gallery"'), sidebar.indexOf("Create gallery\n"));
    expect(create).not.toContain('onPaneChange("history")');
  });

  it("opens Projects and Slots over a page with the builder hidden, from the rail's edge (#117)", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const panes = app.slice(app.indexOf("function panelOverPage()"), app.indexOf("const favoriteIds"));
    expect(panes).toContain("libraryOpen && !pageBuilder");
    // Both keep the page under them, so its rail-edge offset still applies.
    expect(panes.match(/if \(!panelOverPage\(\)\) \{\s*setLibraryOpen\(false\);/g)).toHaveLength(2);
    // The panel is current on the rail while it sits over the page.
    const view = app.slice(app.indexOf("const studioView: StudioView"), app.indexOf('"create";'));
    expect(view.indexOf('"projects"')).toBeLessThan(view.indexOf('"library"'));
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.app-shell\.library-page \.project-slide\.is-open\s*\{\s*z-index:\s*48/);
  });

  it("selects a clicked tile in the detail panel rather than only expanding it", () => {
    const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
    const tile = sidebar.slice(sidebar.indexOf('type: "tile",'), sidebar.indexOf("<div className=\"history-tile-media\">"));
    expect(tile).toContain("onSelect(openId);");
  });

  it("puts the peek's content in the detail panel, with cost, tags, and the #99 slots", () => {
    const html = renderToStaticMarkup(
      createElement(LibraryPeek, {
        generation: { ...item, actualCostUsd: 0.12, tags: ["hero"] },
        variants: [item],
        attachedIds: new Set<string>(),
        attachSupported: true,
        onClose: () => undefined,
        onAttach: () => undefined,
        onSelectVariant: () => undefined,
        onDownload: () => undefined,
        onRemove: () => undefined,
        onTagsChange: () => undefined,
      }),
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Coming with #99"[^>]*>Extend<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Coming with #99"[^>]*>Edit<\/button>/);
    expect(html).toContain("Cost $0.12 charged");
    expect(html).toContain('aria-label="Add tag"');
    const video = renderToStaticMarkup(
      createElement(LibraryPeek, {
        generation: {
          ...item,
          mode: "image-to-video",
          model: "kling-v3",
          mediaType: "video",
          provider: "videorouter",
          providerHost: "fal",
          actualCostUsd: 0.018568,
        },
        variants: [item],
        attachedIds: new Set<string>(),
        attachSupported: true,
        onClose: () => undefined,
        onAttach: () => undefined,
        onSelectVariant: () => undefined,
        onDownload: () => undefined,
        onRemove: () => undefined,
        onTagsChange: () => undefined,
      }),
    );
    expect(video).toContain(">VideoRouter · fal<");
    expect(video).toContain("Cost $0.019 charged");
    expect(video.match(/\$0\.019 charged/g)).toHaveLength(1);
    const waiting = renderToStaticMarkup(
      createElement(LibraryPeek, {
        generation: { ...item, actualCostUsd: null, tags: ["hero"] },
        variants: [item],
        attachedIds: new Set<string>(),
        attachSupported: true,
        onClose: () => undefined,
        onAttach: () => undefined,
        onSelectVariant: () => undefined,
        onDownload: () => undefined,
        onRemove: () => undefined,
        onTagsChange: () => undefined,
      }),
    );
    expect(waiting).not.toContain("Cost ");
    expect(waiting).not.toContain("charged");
    expect(html).toContain(">hero<");
    expect(html).toContain("Click to attach");
    expect(html).toContain(">Download<");
  });

  it("renders the detail panel from App, and the page has no scrim", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toContain("Pick something to see its details.");
    expect(app).toContain("onBackToCreate={closeLibrary}");
    // Neither page has a scrim (#117).
    expect(app).not.toMatch(/className="slide-backdrop"\s+aria-label="Close library"/);
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.sidebar\.is-page \.history-grid\s*\{[^}]*repeat\(auto-fill, minmax\(180px, 1fr\)\)/);
    // The builder hides unless the Builder toggle is on; then the page starts at the builder's edge.
    expect(css).toMatch(/\.app-shell\.library-page:not\(\.builder-shown\) \.main\s*\{\s*visibility:\s*hidden/);
    expect(css).toMatch(/\.app-shell\.library-page\.builder-shown\.library-open \.sidebar\.is-page\s*\{\s*left:\s*var\(--panel-left\)/);
  });
});

describe("Help", () => {
  it("sits in the rail above Settings and beside the avatar on the phone, not floating over the result", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const rail = readFileSync(new URL("../src/components/IconRail.tsx", import.meta.url), "utf8");
    expect(rail.indexOf("{help}")).toBeGreaterThan(rail.indexOf('className="icon-rail-spacer"'));
    expect(rail.indexOf("{help}")).toBeLessThan(rail.indexOf('aria-label="Settings"'));
    expect(app).toContain('help={<HelpButton className="icon-rail-btn is-icon"');
    expect(app.indexOf('className="icon-btn main-top-help"')).toBeLessThan(app.indexOf('className="main-top-account"'));
    expect(app).not.toContain("help-fab");
  });
});
