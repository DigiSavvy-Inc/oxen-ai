import { expect, test, type Locator, type Page } from "@playwright/test";
import { library, makeCollection, makeGallery, makeSlot, slotRow, slotsPanel, uploadTiles } from "./helpers.ts";

async function openFromMenu(page: Page, name: "Library" | "Slots") {
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name }).click();
}

/** On a phone a panel is the whole screen, not a drawer beside the page. */
async function expectFullScreen(page: Page, panel: Locator) {
  const view = page.viewportSize()!;
  await expect
    .poll(async () => {
      const box = await panel.boundingBox();
      return box ? [Math.round(box.x), Math.round(box.width)] : null;
    })
    .toEqual([0, view.width]);
}

test("on a phone the library fills the screen and closes", async ({ page }) => {
  await page.goto("/");
  await openFromMenu(page, "Library");
  const panel = library(page);
  const close = panel.getByRole("button", { name: "Close library" });
  await expect(close).toBeVisible();
  await expectFullScreen(page, panel);
  // The Library page on a phone: its title, and Galleries from its header, since Galleries has no tab.
  await expect(panel.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Galleries", exact: true })).toBeVisible();
  // A tap opens the full-screen peek above the tab bar; Esc closes it and leaves the page open.
  // The phone keeps this: a single output opens the peek, not the desktop stage (#115).
  await panel.getByRole("button", { name: "Open image" }).first().click();
  const peek = page.getByRole("complementary", { name: "Library item" });
  await expectFullScreen(page, peek);
  await expect(panel.getByRole("button", { name: "Collapse image" })).toHaveCount(0);
  const tabBar = (await page.getByRole("navigation", { name: "Studio" }).boundingBox())!;
  const peekBox = (await peek.boundingBox())!;
  expect(peekBox.y + peekBox.height).toBeLessThanOrEqual(tabBar.y + 0.5);
  await page.keyboard.press("Escape");
  await expect(peek).toBeHidden();
  await expect(close).toBeVisible();
  await close.click();
  await expect(close).toBeHidden();
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeVisible();
});

// #111: the builder's Settings block is one summary row; it opens the same block as a sheet.
test("on a phone Settings is one row that opens the Shot settings sheet, and Esc puts focus back", async ({ page }) => {
  await page.goto("/");
  const summary = page.locator(".builder-settings-summary");
  await expect(summary).toBeVisible();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#builder-settings")).toBeHidden();

  await summary.click();
  const sheet = page.getByRole("dialog", { name: "Shot settings" });
  await expect(sheet).toBeVisible();
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(sheet.getByRole("button", { name: "Model" })).toBeVisible();
  await expect(sheet).toBeFocused();
  const tabBar = (await page.getByRole("navigation", { name: "Studio" }).boundingBox())!;
  const box = (await sheet.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tabBar.y + 0.5);

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(summary).toBeFocused();

  await summary.click();
  await page.getByRole("dialog", { name: "Shot settings" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: "Shot settings" })).toBeHidden();
});

test("on a phone the model name filter sits in Shot settings above the tab bar", async ({ page }) => {
  await page.goto("/");
  await page.locator(".builder-settings-summary").click();
  const sheet = page.getByRole("dialog", { name: "Shot settings" });
  await sheet.getByRole("button", { name: "Text → Image", exact: true }).click();
  await sheet.locator(".model-menu-trigger").click();
  const filter = page.getByRole("searchbox", { name: "Filter models" });
  await expect(filter).toBeFocused();
  await expect(page.getByRole("option", { name: /FLUX\.2 Klein 4B/ })).toBeVisible();
  await filter.fill("seed");
  await expect(page.getByRole("option", { name: /Seedream 5\.0 Lite/ }).first()).toBeVisible();
  await expect(page.getByRole("option", { name: /FLUX\.2 Klein 4B/ })).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "Model list" })).toBeVisible();
  const tabBar = (await page.getByRole("navigation", { name: "Studio" }).boundingBox())!;
  const filterBox = (await filter.boundingBox())!;
  expect(filterBox.y).toBeGreaterThanOrEqual(0);
  expect(filterBox.height).toBeGreaterThanOrEqual(44);
  expect(filterBox.y + filterBox.height).toBeLessThan(tabBar.y);
});

// #112: an open project's card is a few short rows, not half the screen.
test("on a phone an open project's card is compact and its prompt actions sit under it", async ({ page }) => {
  await page.goto("/");
  await page.request.post("/api/projects", { data: { name: "Phone card" } });
  await page.reload();
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Projects" }).click();
  await page.getByText("Phone card", { exact: true }).first().click();
  // Opening a project loads it in the background. Acting before its header shows races that load.
  await expect(page.locator("button.project-new-job:visible").first()).toBeVisible();
  await page.keyboard.press("Escape");

  const card = page.locator(".project-header:not(.is-empty)");
  // Full width means the builder's content width, inside its own padding; the card used to take half of it.
  const cardBox = (await card.boundingBox())!;
  const fieldBox = (await page.locator(".prompt-field:visible").first().boundingBox())!;
  expect(cardBox.width, "the card is full width").toBeGreaterThanOrEqual(fieldBox.width - 2);

  // Row 1: the name and ×. Row 2: one summary line.
  const name = (await card.getByRole("button", { name: "Phone card" }).boundingBox())!;
  const close = (await card.getByRole("button", { name: "Close project" }).boundingBox())!;
  expect(Math.abs(close.y - name.y), "× is on the name's row").toBeLessThanOrEqual(2);
  expect(close.height).toBeGreaterThanOrEqual(44);
  const meta = (await card.locator(".project-header-meta").boundingBox())!;
  expect(meta.height, "the summary is one line").toBeLessThanOrEqual(24);

  // The views are one row of finger-sized buttons, with Slots collapsed into one of them.
  const tops = new Set<number>();
  for (const label of ["References", "Jobs", "Spend", "Brief"]) {
    const box = (await card.getByRole("button", { name: label, exact: true }).boundingBox())!;
    expect(box.height, `${label} is a finger-sized target`).toBeGreaterThanOrEqual(44);
    tops.add(Math.round(box.y));
  }
  expect(tops.size, "the views share one row").toBe(1);

  // Save prompt and New sit under the card, from its left edge.
  const save = (await page.getByRole("button", { name: "Save prompt" }).boundingBox())!;
  expect(save.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height);
  expect(Math.abs(save.x - cardBox.x)).toBeLessThanOrEqual(12);
  type Scroller = { scrollWidth: number; clientWidth: number };
  expect(await page.locator("html").evaluate((node: Scroller) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

  await card.getByRole("button", { name: /^Slots/ }).click();
  await expect(slotsPanel(page).getByRole("button", { name: "Close slots" })).toBeVisible();
});

test("on a phone Help sits beside the avatar in the header", async ({ page }) => {
  await page.goto("/");
  const help = page.getByRole("button", { name: "Help" });
  await expect(help).toBeVisible();
  const box = (await help.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await help.click();
  await expect(page.getByRole("dialog", { name: "Docs" })).toBeVisible();
});

test("on a phone slots fill the screen, open, and close", async ({ page }) => {
  await page.goto("/");
  await makeSlot(page, "Pocket", "phone note");
  await page.reload();
  await openFromMenu(page, "Slots");
  const panel = slotsPanel(page);
  const close = panel.getByRole("button", { name: "Close slots" });
  await expect(close).toBeVisible();
  await expectFullScreen(page, panel);

  const row = slotRow(page, "Pocket");
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("button", { name: "Add from gallery" })).toBeVisible();

  await close.click();
  await expect(close).toBeHidden();
});

// The menu is wider than the space right of its button on a narrow phone. It used to hang
// past the right edge, and the browser then scrolled the whole library sideways to show it.
test("on a narrow phone the add-to-slot menu stays on screen and the library stays put", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await makeGallery(page, "PhoneSet", await uploadTiles(page, "phone", 13));
  await makeSlot(page, "PhoneSlot");
  await page.reload();
  await openFromMenu(page, "Library");
  const panel = library(page);
  await panel.getByRole("button", { name: "Galleries", exact: true }).click();
  await panel.getByRole("button", { name: "PhoneSet", exact: true }).click();
  const gallery = panel.getByLabel("Gallery", { exact: true });
  await gallery.getByRole("button", { name: "Select all" }).click();
  await gallery.getByRole("button", { name: "Add 13 to slot" }).click();

  const menu = page.getByRole("menu", { name: "Add 13 to slot" });
  await expect(menu).toBeVisible();
  const onScreen = async () => {
    const box = (await menu.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 390;
  };
  expect(await onScreen(), "menu is inside the screen when it opens").toBe(true);
  await expectFullScreen(page, panel);

  await menu.getByRole("menuitem", { name: /^PhoneSlot/ }).click();
  await expect(menu.getByRole("status")).toHaveText(
    "Added 12 files to PhoneSlot. 1 did not fit. A slot holds 12 files.",
  );
  expect(await onScreen(), "menu is inside the screen after a slot is picked").toBe(true);
  await expectFullScreen(page, panel);
  // Nothing inside the library is scrolled sideways either.
  expect(
    await panel.evaluate((root) =>
      [root, ...root.querySelectorAll("*")].filter((el) => el.scrollLeft !== 0).map((el) => el.className),
    ),
  ).toEqual([]);
});

// Drag is a desktop convenience. On a phone, filing a gallery goes through its menu, and the
// menu has to stay on a 390px screen without pushing the library sideways.
test("on a narrow phone a gallery is filed into a collection from its menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await makeGallery(page, "PocketSet", await uploadTiles(page, "pocket", 2));
  await page.reload();
  await openFromMenu(page, "Library");
  const panel = library(page);
  await panel.getByRole("button", { name: "Galleries", exact: true }).click();

  await panel.getByRole("button", { name: "New collection", exact: true }).click();
  await panel.getByRole("textbox", { name: "New collection name" }).fill("PhoneShoot");
  await panel.getByRole("button", { name: "Create", exact: true }).click();
  const section = panel.getByRole("region", { name: "PhoneShoot" });
  await expect(section.getByText("No galleries yet. Drag one here.")).toBeVisible();

  const onScreen = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 390;
  };

  await panel.getByRole("button", { name: "Move PocketSet to collection" }).click();
  const menu = page.getByRole("menu", { name: "Move PocketSet to collection" });
  await expect(menu).toBeVisible();
  expect(await onScreen(menu), "move menu is inside the screen").toBe(true);
  await menu.getByRole("menuitem", { name: /^PhoneShoot/ }).click();
  await expect(menu).toBeHidden();
  await expect(section.getByRole("button", { name: "PocketSet", exact: true })).toBeVisible();

  await section.getByRole("button", { name: "PhoneShoot options" }).click();
  const options = page.getByRole("menu", { name: "PhoneShoot options" });
  await expect(options.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(options.getByRole("menuitem", { name: "Delete collection" })).toBeVisible();
  expect(await onScreen(options), "section menu is inside the screen").toBe(true);
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();

  await expectFullScreen(page, panel);
  expect(
    await panel.evaluate((root) =>
      [root, ...root.querySelectorAll("*")].filter((el) => el.scrollLeft !== 0).map((el) => el.className),
    ),
  ).toEqual([]);
});

// An opened collection on a 390px phone: full screen, the head on two rows with the tabs under
// it, every drag reachable from a tile's menu, and All assets with a bar that wraps.
test("on a narrow phone an opened collection fills the screen and works from menus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const top = await makeGallery(page, "PhoneTop", await uploadTiles(page, "phonetop", 2));
  const low = await makeGallery(page, "PhoneLow", await uploadTiles(page, "phonelow", 1));
  await makeCollection(page, "PhoneMaya", [top, low]);
  await page.reload();
  await openFromMenu(page, "Library");
  const panel = library(page);
  await panel.getByRole("button", { name: "Galleries", exact: true }).click();
  await panel.getByRole("button", { name: "Open PhoneMaya" }).click();

  const view = panel.getByLabel("Collection", { exact: true });
  const name = view.getByRole("textbox", { name: "Collection name" });
  await expect(name).toHaveValue("PhoneMaya");
  await expectFullScreen(page, panel);
  // The name takes its own row under the back button, and the tabs sit under the name.
  const back = (await view.getByRole("button", { name: "Galleries", exact: true }).boundingBox())!;
  const field = (await name.boundingBox())!;
  const tabs = (await view.getByRole("tablist", { name: "Collection view" }).boundingBox())!;
  expect(field.y).toBeGreaterThan(back.y + back.height - 1);
  expect(tabs.y).toBeGreaterThan(field.y + field.height - 1);

  const onScreen = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 390;
  };
  await view.getByRole("button", { name: "Move PhoneTop to collection" }).click();
  const menu = page.getByRole("menu", { name: "Move PhoneTop to collection" });
  for (const item of ["Move up", "Move down", "Remove from collection"]) {
    await expect(menu.getByRole("menuitem", { name: item })).toBeVisible();
  }
  expect(await onScreen(menu), "tile menu is inside the screen").toBe(true);
  await menu.getByRole("menuitem", { name: "Move down" }).click();
  await expect(view.locator(".collection-tile .gallery-card-name")).toHaveText(["PhoneLow", "PhoneTop"]);

  await view.getByRole("button", { name: "Move PhoneLow to collection" }).click();
  await page
    .getByRole("menu", { name: "Move PhoneLow to collection" })
    .getByRole("menuitem", { name: "Remove from collection" })
    .click();
  await expect(view.locator(".collection-tile .gallery-card-name")).toHaveText(["PhoneTop"]);

  await view.getByRole("tab", { name: "All assets" }).click();
  const grid = view.getByLabel("All assets", { exact: true });
  await expect(grid.getByRole("checkbox", { name: /^Select / })).toHaveCount(2);
  await grid.getByRole("button", { name: "Select page" }).click();
  await expect(grid.getByText("2 selected")).toBeVisible();
  expect(await onScreen(grid.getByRole("button", { name: "Delete the selected files" }))).toBe(true);

  await expectFullScreen(page, panel);
  expect(
    await panel.evaluate((root) =>
      [root, ...root.querySelectorAll("*")].filter((el) => el.scrollLeft !== 0).map((el) => el.className),
    ),
  ).toEqual([]);
});

// Set as cover on a 390px touch phone: shown on the tile without hover, big enough to tap, and
// Reset cover in the head stays on screen.
test.describe("on a touch phone", () => {
  test.use({ hasTouch: true });

  test("Set as cover is tapped on an All assets tile, and Reset cover puts the automatic one back", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const gallery = await makeGallery(page, "PhoneCoverSet", await uploadTiles(page, "phonecover", 2));
    await makeCollection(page, "PhoneCover", [gallery]);
    const savedCover = async () => {
      const { collections } = (await (await page.request.get("/api/collections")).json()) as {
        collections: { name: string; cover: { key: string; chosen: boolean } | null }[];
      };
      return collections.find((entry) => entry.name === "PhoneCover")?.cover ?? null;
    };
    await page.reload();
    await openFromMenu(page, "Library");
    const panel = library(page);
    await panel.getByRole("button", { name: "Galleries", exact: true }).tap();
    await panel.getByRole("button", { name: "Open PhoneCover" }).tap();
    const view = panel.getByLabel("Collection", { exact: true });
    await view.getByRole("tab", { name: "All assets" }).tap();
    const grid = view.getByLabel("All assets", { exact: true });

    // No pointer has hovered the tile: the control is there and a finger-sized target.
    const set = grid.getByRole("button", { name: "Set phonecover-2.png as cover" });
    await expect(set).toBeVisible();
    const box = (await set.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(30);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await set.tap();
    await expect(grid.getByRole("img", { name: "Cover", exact: true })).toHaveCount(1);
    await expect.poll(savedCover).toMatchObject({ chosen: true });

    const reset = view.getByRole("button", { name: "Reset cover" });
    await expect(reset).toBeVisible();
    const resetBox = (await reset.boundingBox())!;
    expect(resetBox.x + resetBox.width).toBeLessThanOrEqual(390);
    await reset.tap();
    await expect(reset).toBeHidden();
    await expect.poll(savedCover).toMatchObject({ chosen: false });
    await expectFullScreen(page, panel);
  });
});

// The tab bar is fixed to the bottom of a phone. Scrolled to the end, or scrolled just far enough
// to show it, Generate sits above the tab bar, so a tap reaches Generate and not the tab bar (#107).
test("on a phone the tab bar never covers Generate", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto("/");
  const generate = page.locator(".builder-foot .primary-btn");
  await expect(generate).toBeVisible();
  const tabBar = page.getByRole("navigation", { name: "Studio" });

  const expectAboveTabBar = async () => {
    const bar = (await tabBar.boundingBox())!;
    const box = (await generate.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 0.5);
    const reached = await generate.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      // The e2e config has no DOM lib, so reach the page's document through the element.
      const hit = button.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return Boolean(hit && button.contains(hit));
    });
    expect(reached).toBe(true);
  };

  await page.locator(".main").evaluate((main) => {
    main.scrollTop = main.scrollHeight;
  });
  await expectAboveTabBar();

  await page.locator(".main").evaluate((main) => {
    main.scrollTop = 0;
  });
  await generate.evaluate((button) => button.scrollIntoView({ block: "nearest" }));
  await expectAboveTabBar();
});
