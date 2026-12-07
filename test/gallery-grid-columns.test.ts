import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");

describe("open gallery grid", () => {
  it("fits as many columns as the width allows, like the Library grid, instead of a fixed three", () => {
    // A fixed three made each tile a third of a wide Galleries page: a few huge crops per screen.
    const rule = css.match(/\n\.gallery-manage-grid \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr));");
    expect(rule).not.toMatch(/repeat\(3,/);
  });

  it("keeps two columns on a phone", () => {
    const phone = css.slice(css.indexOf(".gallery-image-find.field,"));
    expect(phone).toMatch(/\.gallery-manage-grid \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  });
});
