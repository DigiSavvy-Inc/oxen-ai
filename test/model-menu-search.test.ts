import { describe, expect, it } from "vitest";
import { filterModels } from "../src/lib/model-menu";

// VideoRouter rows have no display name, so the menu shows and searches the id.
const models = [
  { id: "flux-3.1-video" },
  { id: "runware/flux-3.1-video-fast" },
  { id: "toapis/seedance-2-5" },
  { id: "fal/seedance-2.5" },
  { id: "fal/flux-3-extend" },
];
const ids = (query: string) => filterModels(models, query).map((model) => model.id);

describe("model menu search", () => {
  it("finds a version typed with spaces, however the id spells it", () => {
    // "flux 3.1" found nothing: the id is "flux-3.1-video", and a plain substring needs the hyphen.
    expect(ids("flux 3.1")).toEqual(["flux-3.1-video", "runware/flux-3.1-video-fast"]);
    expect(ids("seedance 2.5")).toEqual(["toapis/seedance-2-5", "fal/seedance-2.5"]);
  });

  it("still matches plain substrings and keeps unrelated rows out", () => {
    expect(ids("runware")).toEqual(["runware/flux-3.1-video-fast"]);
    expect(ids("kling")).toEqual([]);
    expect(ids("  ")).toHaveLength(models.length);
  });

  it("matches the shown name and skips a description that is not that name", () => {
    const named = [{ id: "flux-3.1-video", display_name: "Flux Video", description: "text-to-image" }];
    expect(filterModels(named, "text-to-image")).toEqual([]);
    expect(filterModels(named, "FLUX").map((model) => model.id)).toEqual(["flux-3.1-video"]);
  });
});
