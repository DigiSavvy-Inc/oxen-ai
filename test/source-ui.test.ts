import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LibraryPeek } from "../src/components/LibraryPeek";
import { Sidebar } from "../src/components/Sidebar";
import type { Generation } from "../src/lib/api";
import { apiSourceName } from "../src/lib/generation-source";

/** #97: the library says which outputs an API token made, so they stand apart from web runs. */

function gen(partial: Partial<Generation> & Pick<Generation, "id">): Generation {
  return {
    oxenGenerationId: partial.id,
    mode: "text-to-image",
    model: "flux",
    prompt: "ox",
    status: "succeeded",
    mediaType: "image",
    resultUrl: "https://studio.example/a.png",
    errorMessage: null,
    batchId: partial.id,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

const agentRun = gen({
  id: "agent-1",
  source: "api",
  sourceTokenId: "tok-1",
  sourceTokenName: "Claude Code",
  clientNote: "The Sponsor, shot 14 extension",
});
const webRun = gen({ id: "web-1", source: "web" });

function sidebar(extra: Record<string, unknown>) {
  return renderToStaticMarkup(
    createElement(Sidebar, {
      logoUrl: "/logo.svg",
      generations: [webRun],
      selectedId: null,
      onSelect: () => {},
      galleryName: "",
      onGalleryNameChange: () => {},
      galleryItems: [],
      gallerySaving: false,
      galleryAdding: false,
      galleryStatus: null,
      onGalleryAddFiles: () => {},
      onGalleryRemove: () => {},
      onCreateGallery: () => {},
      onCreateGalleryClose: () => {},
      onCreateGallerySave: () => {},
      onToggleHistory: () => {},
      galleryAccept: "image/*",
      galleryDropLabel: "Drop images",
      tagInput: "",
      appliedTag: "",
      allTags: [],
      onTagInput: () => {},
      page: 1,
      pageCount: 1,
      onPage: () => {},
      createGalleryOpen: false,
      onSource: () => {},
      ...extra,
    } as never),
  );
}

describe("source badge", () => {
  it("names the token on an API run and shows nothing on a web run", () => {
    expect(apiSourceName(agentRun)).toBe("Claude Code");
    expect(apiSourceName(webRun)).toBeNull();
    // Rows from before #97 carry no source: they are web runs.
    expect(apiSourceName(gen({ id: "old" }))).toBeNull();
    expect(apiSourceName(gen({ id: "nameless", source: "api", sourceTokenName: " " }))).toBe("API");

    const both = sidebar({ generations: [agentRun, webRun] });
    expect(both.match(/class="history-source-badge"/g)).toHaveLength(1);
    expect(both).toContain(">Claude Code<");
    expect(sidebar({ generations: [webRun] })).not.toContain("history-source-badge");
  });

  it("shows the token and the note in the peek", () => {
    const peek = renderToStaticMarkup(
      createElement(LibraryPeek, {
        generation: agentRun,
        variants: [agentRun],
        attachedIds: new Set<string>(),
        attachSupported: false,
        onClose: () => undefined,
        onAttach: () => undefined,
        onSelectVariant: () => undefined,
      }),
    );
    expect(peek).toContain("Claude Code");
    expect(peek).toContain("The Sponsor, shot 14 extension");
    const web = renderToStaticMarkup(
      createElement(LibraryPeek, {
        generation: webRun,
        variants: [webRun],
        attachedIds: new Set<string>(),
        attachSupported: false,
        onClose: () => undefined,
        onAttach: () => undefined,
        onSelectVariant: () => undefined,
      }),
    );
    expect(web).not.toContain("history-source");
  });
});

describe("source filter", () => {
  const tokens = [
    { id: "tok-1", name: "Claude Code" },
    { id: "tok-2", name: "Render agent" },
  ];

  it("stays out of the way until a token has made a run", () => {
    expect(sidebar({ sourceTokens: [] })).not.toContain('aria-label="Made in"');
    const shown = sidebar({ sourceTokens: tokens });
    expect(shown).toContain('aria-label="Made in"');
    expect(shown).toContain(">Web app<");
    expect(shown).toContain(">API<");
    // The token choice appears only with API picked.
    expect(shown).not.toContain('aria-label="API token"');
  });

  it("offers every token, or one, once API is chosen", () => {
    const api = sidebar({ sourceTokens: tokens, source: "api", sourceToken: "tok-2" });
    expect(api).toContain('aria-label="API token"');
    expect(api).toContain(">Every token<");
    expect(api).toContain('<option value="tok-2" selected="">Render agent</option>');
    expect(sidebar({ sourceTokens: tokens, source: "api", generations: [] })).toContain("No API runs match.");
  });
});
