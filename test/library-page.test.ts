import { describe, expect, it } from "vitest";
import {
  libraryCountSql,
  libraryFacetsFromRows,
  libraryFacetsSql,
  libraryListSql,
  parseLibraryPage,
} from "../worker/library-page";

describe("parseLibraryPage", () => {
  it("defaults to 36 history groups on page 1", () => {
    expect(parseLibraryPage(undefined, undefined, undefined)).toEqual({
      page: 1,
      pageSize: 36,
      tag: "",
      media: "",
      provider: "",
      model: "",
    });
  });

  it("rejects page sizes outside the allowed steps", () => {
    expect(parseLibraryPage("2", "100", "#Campaign")).toEqual({
      page: 2,
      pageSize: 36,
      tag: "Campaign",
      media: "",
      provider: "",
      model: "",
    });
    expect(parseLibraryPage("0", "48", "  logo ", "clip")).toEqual({
      page: 1,
      pageSize: 48,
      tag: "logo",
      media: "",
      provider: "",
      model: "",
    });
    expect(parseLibraryPage("1", "24", "", "video")).toMatchObject({ media: "video" });
  });

  it("keeps a known provider and a stored model id, and ignores anything else", () => {
    expect(parseLibraryPage("1", "36", "", "image", "VideoRouter", "  seedance-2.5  ")).toMatchObject({
      media: "image",
      provider: "videorouter",
      model: "seedance-2.5",
    });
    expect(parseLibraryPage("1", "36", "", "", "not-a-provider", "flux")).toMatchObject({
      provider: "",
      model: "flux",
    });
    expect(parseLibraryPage("1", "36", "", "", "", "bad\nid")).toMatchObject({ model: "" });
    expect(parseLibraryPage("1", "36", "", "", "", "x".repeat(201))).toMatchObject({ model: "" });
  });
});

describe("library page sql", () => {
  it("pages by history group and offsets from the requested page", () => {
    const query = parseLibraryPage("3", "12", "");
    const list = libraryListSql("user-1", query);
    expect(list.sql).toContain("LIMIT ?");
    expect(list.sql).toContain("OFFSET ?");
    expect(list.sql).not.toContain("LIMIT 100");
    expect(list.sql).toContain("media_type = ?");
    expect(list.sql).toContain("model = ?");
    expect(list.sql).toContain("CASE WHEN provider IN ('oxen', 'videorouter')");
    expect(list.binds).toEqual(["user-1", "", "", "", "", "", "", "", "user-1", "%%", 12, 24, "user-1"]);
    const count = libraryCountSql("user-1", query);
    expect(count.sql).toContain("COUNT(*)");
    expect(count.binds).toEqual(["user-1", "", "", "", "", "", "", "", "user-1", "%%"]);
    const videos = libraryListSql("user-1", { ...query, media: "video" });
    expect(videos.binds.slice(0, 9)).toEqual(["user-1", "video", "video", "", "", "", "", "", "user-1"]);
    const scoped = libraryListSql("user-1", query, "profile-1");
    expect(scoped.sql).toContain("profile_id = ?");
    expect(scoped.binds).toEqual([
      "user-1",
      "profile-1",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "user-1",
      "%%",
      12,
      24,
      "user-1",
      "profile-1",
    ]);
    expect(libraryListSql("user-1", query).sql).not.toContain("profile_id");
  });

  it("filters by the provider and model already stored on the rows", () => {
    const query = parseLibraryPage("1", "36", "", "", "videorouter", "kling-3");
    const list = libraryListSql("user-1", query);
    expect(list.binds.slice(0, 9)).toEqual([
      "user-1",
      "",
      "",
      "videorouter",
      "videorouter",
      "kling-3",
      "kling-3",
      "",
      "user-1",
    ]);
    const facets = libraryFacetsSql("user-1", "profile-1");
    expect(facets.sql).toContain("CASE WHEN provider IN ('oxen', 'videorouter')");
    expect(facets.sql).toContain("GROUP BY 1, model");
    expect(facets.binds).toEqual(["user-1", "profile-1"]);
  });

  it("treats a database without the provider column as Oxen only", () => {
    const all = libraryListSql("user-1", parseLibraryPage("1", "36", ""), null, false);
    expect(all.sql).not.toContain("CASE WHEN provider");
    expect(all.sql).not.toContain("1 = 0");
    expect(all.sql).toContain("model = ?");
    const other = libraryListSql(
      "user-1",
      parseLibraryPage("1", "36", "", "", "videorouter", "kling-3"),
      null,
      false,
    );
    expect(other.sql).toContain("AND 1 = 0");
    expect(other.sql).not.toContain("CASE WHEN provider");
    expect(other.binds.slice(0, 7)).toEqual(["user-1", "", "", "kling-3", "kling-3", "", "user-1"]);
    const facets = libraryFacetsSql("user-1", null, false);
    expect(facets.sql).toContain("'oxen' AS provider");
    expect(facets.sql).not.toContain("CASE WHEN provider");
  });
});

describe("library facets", () => {
  it("lists the providers and models on the rows, and reads a missing provider as Oxen", () => {
    expect(
      libraryFacetsFromRows([
        { provider: null, model: "flux-pro" },
        { provider: "videorouter", model: "kling-3" },
        { provider: "videorouter", model: "kling-3" },
        { provider: "somewhere-else", model: "wan" },
        { provider: "oxen", model: "  " },
        { model: "" },
      ]),
    ).toEqual({
      providers: ["oxen", "videorouter"],
      models: [
        { provider: "oxen", id: "flux-pro" },
        { provider: "oxen", id: "wan" },
        { provider: "videorouter", id: "kling-3" },
      ],
    });
  });
});
