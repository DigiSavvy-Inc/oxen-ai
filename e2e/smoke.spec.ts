import { expect, test } from "@playwright/test";
import { library } from "./helpers.ts";

test("a signed-in person lands on the composer", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Studio" });
  for (const name of ["Create", "Library", "Projects", "Slots", "Galleries", "Settings"]) {
    await expect(nav.getByRole("button", { name })).toBeVisible();
  }
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Generate/ })).toBeVisible();
});

test("the library opens and closes from the button and from the keyboard", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Studio" });
  const close = library(page).getByRole("button", { name: "Close library" });

  await nav.getByRole("button", { name: "Library" }).click();
  await expect(close).toBeVisible();
  // Past work that was seeded shows up as tiles.
  await expect(library(page).getByRole("checkbox", { name: "Select image" })).toHaveCount(3);
  await close.click();
  await expect(close).toBeHidden();

  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(close).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(close).toBeHidden();
});

// #111: past work is a page right of the rail; the builder is hidden while it is open.
test("the Library page groups by day, shows a clicked tile in its detail panel, and Esc returns to Create", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Studio" });
  await nav.getByRole("button", { name: "Library" }).click();
  const panel = library(page);
  await expect(panel.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  await expect(panel.getByRole("heading", { name: "Today", level: 2 })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeHidden();
  await expect(panel.getByText("Pick something to see its details.")).toBeVisible();

  // #115: a single output opens the stage under its row too, and the next pick replaces it.
  await panel.getByRole("button", { name: "Open image" }).first().click();
  await expect(panel.getByRole("button", { name: "Collapse image" })).toHaveCount(1);
  await panel.getByRole("button", { name: "Open image" }).first().click();
  await expect(panel.getByRole("button", { name: "Collapse image" })).toHaveCount(1);
  await expect(panel.locator(".history-row-detail")).toHaveCount(1);
  const detail = panel.getByRole("complementary", { name: "Library item" });
  await expect(detail.getByRole("button", { name: "Extend" })).toBeDisabled();
  await expect(detail.getByRole("button", { name: "Edit" })).toBeDisabled();
  await expect(detail.getByRole("textbox", { name: "Add tag" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "Close library" })).toBeHidden();
  await expect(nav.getByRole("button", { name: "Create" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeVisible();
});

// #117: Galleries is a page too, and both pages have a Builder toggle that is remembered.
test("Galleries opens as a page, and Builder shows the builder beside it", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Studio" });
  const prompt = page.getByRole("combobox", { name: /Describe the shot/ });
  await nav.getByRole("button", { name: "Galleries" }).click();
  const panel = library(page);
  await expect(panel.getByRole("heading", { name: "Galleries", level: 1 })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Galleries" })).toHaveAttribute("aria-current", "page");
  await expect(prompt).toBeHidden();

  const builder = panel.getByRole("button", { name: "Builder", exact: true });
  await expect(builder).toHaveAttribute("aria-pressed", "false");
  await builder.click();
  await expect(builder).toHaveAttribute("aria-pressed", "true");
  await expect(prompt).toBeVisible();
  // The page starts at the builder's edge, so it does not cover the prompt.
  const promptBox = (await prompt.boundingBox())!;
  const pageBox = (await panel.boundingBox())!;
  expect(pageBox.x).toBeGreaterThanOrEqual(promptBox.x + promptBox.width - 1);

  // The choice is remembered, and the Library page uses it too.
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(panel.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Builder", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(prompt).toBeVisible();
  await panel.getByRole("button", { name: "Builder", exact: true }).click();
  await expect(prompt).toBeHidden();

  // Esc closes the page and returns to Create, where the builder always shows and there is no toggle.
  await page.keyboard.press("Escape");
  await expect(nav.getByRole("button", { name: "Create" })).toHaveAttribute("aria-current", "page");
  await expect(prompt).toBeVisible();
  await expect(page.getByRole("button", { name: "Builder", exact: true })).toBeHidden();
});

test("Help sits in the rail and opens the docs", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Help" }).click();
  await expect(page.getByRole("dialog", { name: "Docs" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Docs" })).toBeHidden();
});

test("settings opens", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Oxen API key" })).toBeVisible();
});

// #121: on desktop an open project is a label over one bar, not half the builder with its own view buttons.
test("on desktop an open project is one full-width bar under a Project label", async ({ page }) => {
  await page.goto("/");
  await page.request.post("/api/projects", { data: { name: "Desk bar" } });
  await page.reload();
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Projects" }).click();
  await page.getByText("Desk bar", { exact: true }).first().click();
  // Opening a project loads it in the background. Acting before its header shows races that load.
  await expect(page.locator("button.project-new-job:visible").first()).toBeVisible();
  await page.keyboard.press("Escape");

  const label = page.locator(".project-header-label");
  await expect(label).toBeVisible();
  const bar = page.locator(".project-header:not(.is-empty)");
  const barBox = (await bar.boundingBox())!;
  expect((await label.boundingBox())!.y, "the label sits above the bar").toBeLessThan(barBox.y);
  const fieldBox = (await page.locator(".prompt-field:visible").first().boundingBox())!;
  expect(barBox.width, "the bar is full width").toBeGreaterThanOrEqual(fieldBox.width - 2);

  // One row: name, summary, Slots, New job, and × share a line, in that order.
  const row = [
    bar.getByRole("button", { name: "Desk bar" }),
    bar.locator(".project-header-meta"),
    bar.getByRole("button", { name: /^Slots/ }),
    bar.getByRole("button", { name: "New job" }),
    bar.getByRole("button", { name: "Close project" }),
  ];
  let lastX = -1;
  for (const item of row) {
    const box = (await item.boundingBox())!;
    const middle = box.y + box.height / 2;
    expect(middle, "on the bar's one row").toBeGreaterThan(barBox.y);
    expect(middle, "on the bar's one row").toBeLessThan(barBox.y + barBox.height);
    expect(box.x, "in order").toBeGreaterThan(lastX);
    lastX = box.x;
  }
  const meta = (await bar.locator(".project-header-meta").boundingBox())!;
  expect(meta.height, "the summary is one line").toBeLessThanOrEqual(24);
  await expect(bar.getByRole("button", { name: /^Slots/ })).toHaveAttribute("title", /^Open slots/);

  // The views are tabs in Projects, so the bar does not repeat them.
  for (const view of ["References", "Jobs", "Spend", "Brief"]) {
    await expect(bar.getByRole("button", { name: view, exact: true })).toHaveCount(0);
  }

  // Save prompt sits under the bar, from its left edge.
  const save = (await page.getByRole("button", { name: "Save prompt" }).boundingBox())!;
  expect(save.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
  expect(Math.abs(save.x - barBox.x)).toBeLessThanOrEqual(12);

  // The name still opens Projects.
  await bar.getByRole("button", { name: "Desk bar" }).click();
  await expect(page.getByRole("complementary", { name: "Projects" })).toBeVisible();
});
