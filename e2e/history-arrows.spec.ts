import { expect, test } from "@playwright/test";
import { library } from "./helpers.ts";

test("opened history items step with the arrows and the arrow keys", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Library" }).click();
  const panel = library(page);
  await panel.getByRole("button", { name: "Open image" }).first().click();

  const frame = panel.locator(".history-expand-frame");
  const preview = panel.locator(".history-expand-preview");
  await expect(preview).toHaveAttribute("data-preview-id", "e2e-gen-1");
  await expect(frame.getByRole("button", { name: "Previous" })).toHaveCount(0);
  await expect(frame.getByRole("button", { name: "Next" })).toBeVisible();

  await frame.getByRole("button", { name: "Next" }).click();
  await expect(preview).toHaveAttribute("data-preview-id", "e2e-gen-2");
  await expect(frame.getByRole("button", { name: "Previous" })).toBeVisible();
  await expect(frame.getByRole("button", { name: "Next" })).toBeVisible();
  await frame.screenshot({ path: "test-results/gallery-arrows-back.png" });

  await page.keyboard.press("ArrowRight");
  await expect(preview).toHaveAttribute("data-preview-id", "e2e-gen-3");
  await expect(frame.getByRole("button", { name: "Next" })).toHaveCount(0);
  await expect(frame.getByRole("button", { name: "Previous" })).toBeVisible();

  await page.keyboard.press("ArrowLeft");
  await expect(preview).toHaveAttribute("data-preview-id", "e2e-gen-2");
});
