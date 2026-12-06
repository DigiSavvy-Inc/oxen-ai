import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tileRange, tileTick } from "../src/lib/media-selection";

// Grid order runs across day groups: today's tiles, then yesterday's.
const grid = ["today-1", "today-2", "today-3", "yesterday-1", "yesterday-2"];

describe("Shift-click range in the Library grid (#115)", () => {
  it("takes every tile from the anchor through the clicked one, across day groups", () => {
    expect(tileRange(grid, "today-2", "yesterday-1")).toEqual(["today-2", "today-3", "yesterday-1"]);
  });

  it("runs backwards the same way, so the anchor can sit after the clicked tile", () => {
    expect(tileRange(grid, "yesterday-2", "today-3")).toEqual(["today-3", "yesterday-1", "yesterday-2"]);
  });

  it("takes only the clicked tile with no anchor, so a first Shift-click cannot tick the whole page", () => {
    expect(tileRange(grid, null, "today-3")).toEqual(["today-3"]);
  });

  it("takes only the clicked tile when the anchor was deleted or paged away", () => {
    expect(tileRange(grid, "gone", "yesterday-1")).toEqual(["yesterday-1"]);
  });

  it("takes nothing when the clicked tile is not listed", () => {
    expect(tileRange(grid, "today-1", "gone")).toEqual([]);
  });

  it("takes just the tile when it is its own anchor", () => {
    expect(tileRange(grid, "today-2", "today-2")).toEqual(["today-2"]);
  });
});

describe("Ticking Library tiles, by click or by checkbox (#115)", () => {
  it("Shift-ticks the range from the anchor and keeps the anchor, so a second Shift-tick reshapes the range", () => {
    const first = tileTick(grid, "today-2", "yesterday-1", true);
    expect(first).toEqual({ range: true, tiles: ["today-2", "today-3", "yesterday-1"], anchor: "today-2" });
    const second = tileTick(grid, first.anchor, "today-1", true);
    expect(second.tiles).toEqual(["today-1", "today-2"]);
  });

  it("toggles one tile on a plain tick and makes it the anchor for the next Shift-tick", () => {
    const plain = tileTick(grid, "today-1", "today-3", false);
    expect(plain).toEqual({ range: false, tiles: ["today-3"], anchor: "today-3" });
    expect(tileTick(grid, plain.anchor, "yesterday-2", true).tiles).toEqual([
      "today-3",
      "yesterday-1",
      "yesterday-2",
    ]);
  });
});

describe("Library tile clicks (#115)", () => {
  const sidebar = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
  const click = sidebar.slice(sidebar.indexOf("function tileClick("), sidebar.indexOf("function batchTile("));

  it("opens the stage for every tile on desktop, a single output included", () => {
    expect(sidebar).not.toContain("if (multi || expanded)");
    expect(click).toContain('type: "tile"');
    expect(click).toContain("onSelect(openId)");
  });

  it("ticks a range on Shift and toggles one tile on Cmd or Ctrl, without opening the stage", () => {
    const shift = click.slice(click.indexOf("event.shiftKey"), click.indexOf("event.metaKey"));
    expect(shift).toContain("tickTile(batch.id, true)");
    expect(shift).toContain("return;");
    expect(shift).not.toContain('type: "tile"');
    const toggle = click.slice(click.indexOf("event.metaKey"), click.indexOf('type: "tile"'));
    expect(toggle).toContain("tickTile(batch.id, false)");
    expect(toggle).toContain("return;");
  });

  it("passes Shift from the tile checkbox, so Shift-ticking a checkbox extends the range too", () => {
    const tile = sidebar.slice(sidebar.indexOf("function batchTile("), sidebar.indexOf("function rowDetail("));
    const box = tile.slice(tile.indexOf('className="gallery-select history-select"'));
    const change = box.slice(box.indexOf("onChange="), box.indexOf("</label>"));
    expect(change).toContain("shiftKey");
    expect(change).toContain("tickTile(batch.id,");
    expect(change).not.toContain("toggleIds(");
  });
});
