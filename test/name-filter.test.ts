import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAME_FILTER_EMPTY, nameMatches } from "../src/lib/name-filter";
import { modelLabel, placeModelMenu } from "../src/lib/model-menu";

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

describe("name filter", () => {
  it("matches a gallery or slot name as a case-insensitive substring", () => {
    expect(nameMatches("Jennalise - Kimono", "jenna")).toBe(true);
    expect(nameMatches("Jennalise 2", "LISE")).toBe(true);
    expect(nameMatches("Grace Beach", "beach")).toBe(true);
    expect(nameMatches("Nora", "grace")).toBe(false);
    expect(nameMatches("Holds - Lifts and Carries", "lift")).toBe(true);
  });

  it("treats a blank field as every name", () => {
    expect(nameMatches("Nora", "")).toBe(true);
    expect(nameMatches("Nora", "   ")).toBe(true);
    expect(nameMatches("", "n")).toBe(false);
  });

  it("uses one plain line when nothing matches", () => {
    expect(NAME_FILTER_EMPTY).toBe("No match");
  });
});

describe("name filter on the long menus", () => {
  const gallery = source("../src/components/HistoryGalleryActions.tsx");
  const slot = source("../src/components/SlotAddActions.tsx");
  const pick = source("../src/components/GalleryPickMenu.tsx");
  const browser = source("../src/components/GalleryBrowser.tsx");
  const collections = source("../src/components/CollectionView.tsx");
  const cast = source("../src/components/ProjectCast.tsx");
  const field = source("../src/components/NameFilterField.tsx");
  const css = source("../src/index.css");

  it("filters Gallery by name, leaves the row click as add, and pins New gallery", () => {
    expect(gallery).toContain('addLabel = "Gallery"');
    expect(gallery).toContain('label="Filter galleries"');
    expect(gallery).toContain("nameMatches(gallery.name, query)");
    expect(gallery).toContain("NAME_FILTER_EMPTY");
    expect(gallery).toContain("onClick={() => void add(gallery.id, incoming)}");
    const filterAt = gallery.indexOf("<NameFilterField");
    const listAt = gallery.indexOf('className="history-gallery-choices"');
    const pinAt = gallery.indexOf('className="history-gallery-pin"');
    const newAt = gallery.indexOf(">New gallery<");
    expect(filterAt).toBeGreaterThan(-1);
    expect(filterAt).toBeLessThan(listAt);
    expect(listAt).toBeLessThan(pinAt);
    expect(pinAt).toBeLessThan(newAt);
    expect(gallery).not.toContain('open("new")');
  });

  it("filters Add to slot by name and keeps New slot", () => {
    expect(slot).toContain('label="Filter slots"');
    expect(slot).toContain("nameMatches(slot.name, query)");
    expect(slot).toContain("NAME_FILTER_EMPTY");
    expect(slot).toContain("New slot…");
    const menu = slot.slice(slot.indexOf('role="menu"'));
    expect(menu.indexOf("<NameFilterField")).toBeGreaterThan(-1);
    expect(menu.indexOf("<NameFilterField")).toBeLessThan(menu.indexOf("New slot…"));
  });

  it("filters Choose a gallery, Add galleries, and Add gallery the same way", () => {
    expect(browser).toContain("<GalleryPickMenu");
    expect(browser).toContain('label="Gallery to import into"');
    expect(browser).toContain('label="Destination gallery"');
    expect(browser).toContain('emptyLabel="Choose a gallery"');
    expect(browser).toContain('void place("copy")');
    expect(browser).toContain('void place("move")');
    expect(pick).toContain('label="Filter galleries"');
    expect(pick).toContain("nameMatches(option.name, query)");
    expect(pick).toContain("NAME_FILTER_EMPTY");
    expect(collections).toContain("nameMatches(choice.gallery.name, query)");
    expect(collections).toContain("NAME_FILTER_EMPTY");
    expect(cast).toContain("nameMatches(gallery.name, galleryFind)");
    expect(cast).toContain("NAME_FILTER_EMPTY");
    expect(field).toContain("autoFocus");
  });

  it("leaves the short menus alone", () => {
    for (const path of [
      "../src/components/DeleteMenu.tsx",
      "../src/components/GalleryRoleSelect.tsx",
      "../src/components/Sidebar.tsx",
    ]) {
      const text = source(path);
      expect(text).not.toContain("NameFilterField");
      expect(text).not.toContain("nameMatches");
    }
  });

  it("filters the model menu by the shown name and leaves the row click as select", () => {
    const menu = source("../src/components/ModelMenu.tsx");
    const filter = source("../src/lib/model-menu.ts");
    expect(menu).toContain("<NameFilterField");
    expect(menu).toContain('label="Filter models"');
    expect(menu).toContain("NAME_FILTER_EMPTY");
    expect(menu).toContain("onChoose={() => choose(model.id)}");
    const filterAt = menu.indexOf("<NameFilterField");
    const listAt = menu.indexOf('className="model-menu-list"');
    expect(filterAt).toBeGreaterThan(-1);
    expect(filterAt).toBeLessThan(listAt);
    expect(filter).toContain("nameMatches(label, needle)");
    expect(nameMatches(modelLabel({ id: "flux-3.1-video", display_name: "Flux 3.1 Video" }), "flux")).toBe(true);
    expect(nameMatches(modelLabel({ id: "kling-v2", display_name: "Kling 2.0" }), "KLING")).toBe(true);
  });

  it("keeps the model filter on screen above the phone tab bar", () => {
    const nearTheTop = placeModelMenu({
      trigger: { top: 120, bottom: 164, left: 16, width: 340 },
      viewport: { width: 390, height: 844 },
      block: false,
      tabBar: 52,
    });
    expect(nearTheTop.top).toBe(170);
    expect((nearTheTop.top ?? 0) + nearTheTop.maxHeight).toBeLessThanOrEqual(844 - 52);
    expect(nearTheTop.maxHeight).toBeGreaterThan(44);

    const low = placeModelMenu({
      trigger: { top: 600, bottom: 644, left: 16, width: 340 },
      viewport: { width: 390, height: 844 },
      block: false,
      tabBar: 52,
    });
    const popTop = 844 - (low.bottom ?? 0) - low.maxHeight;
    expect(popTop).toBeGreaterThanOrEqual(0);
    expect(844 - (low.bottom ?? 0)).toBeLessThanOrEqual(600);

    const desktop = placeModelMenu({
      trigger: { top: 700, bottom: 732, left: 100, width: 280 },
      viewport: { width: 1400, height: 900 },
      block: false,
      tabBar: 0,
    });
    expect(desktop.top).toBeUndefined();
    expect(desktop.maxHeight).toBe(320);
  });

  it("keeps the filter inside the cream menu, unclipped, and tappable on a phone", () => {
    const rule = css.slice(
      css.indexOf(".history-gallery-pop .field.name-filter"),
      css.indexOf(".history-gallery-pop .field.name-filter:focus"),
    );
    expect(rule).toContain("flex: 0 0 auto;");
    expect(rule).toContain("max-width: none;");
    const phone = css.slice(css.indexOf("@media (max-width: 860px)", css.indexOf(".name-filter")));
    expect(phone).toContain(".model-menu-pop .field.name-filter");
    expect(phone).toContain("font-size: 16px;");
    expect(phone).toContain("min-height: 44px;");
    expect(phone).toContain("var(--tab-bar-space)");
    expect(css).toContain(".history-gallery-tools.is-below .history-gallery-pop");
  });
});
