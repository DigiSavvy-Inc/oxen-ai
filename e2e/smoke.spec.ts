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
