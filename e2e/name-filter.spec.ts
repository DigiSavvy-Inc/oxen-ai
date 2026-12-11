import { expect, test } from "@playwright/test";
import { makeGallery, makeSlot, openLibrary } from "./helpers.ts";

const GALLERIES = [
  "Nora",
  "Jennalise - Kimono",
  "Jennalise 2",
  "Jennalise",
  "Holds - Lifts and Carries",
  "Ronnie",
  "Grace Beach",
  "Grace 2",
];

test("a name filter narrows Gallery and Add to slot, and a click still adds", async ({ page }) => {
  await page.goto("/");
  for (const name of GALLERIES) await makeGallery(page, name, []);
  // Slot handles must not collide with a gallery handle, so none of these is a gallery name.
  for (const name of ["Maya", "Grace", "Holds"]) await makeSlot(page, name);

  const panel = await openLibrary(page);
  await panel.getByRole("checkbox", { name: "Select image" }).first().check();
  await expect(panel.getByText("1 selected")).toBeVisible();

  await panel.getByRole("button", { name: "Gallery", exact: true }).click();
  const galleries = panel.getByRole("menu", { name: "Gallery" });
  const galleryFilter = galleries.getByRole("searchbox", { name: "Filter galleries" });
  await expect(galleryFilter).toBeFocused();
  await galleryFilter.fill("jen");
  await expect(galleries.getByRole("menuitem", { name: "New gallery", exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem")).toHaveCount(4);
  await expect(galleries.getByRole("menuitem", { name: "Jennalise - Kimono", exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem", { name: "Jennalise 2", exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem", { name: "Jennalise", exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem", { name: "Nora", exact: true })).toHaveCount(0);
  await expect(galleries.getByRole("menuitem", { name: "Grace Beach", exact: true })).toHaveCount(0);
  await galleries.screenshot({ path: "e2e/.state/gallery-name-filter.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  const filterBox = await galleryFilter.boundingBox();
  const tabBox = await page.locator(".phone-tab-bar").boundingBox();
  expect(filterBox).toBeTruthy();
  expect(tabBox).toBeTruthy();
  expect(filterBox!.y + filterBox!.height).toBeLessThan(tabBox!.y);
  await page.setViewportSize({ width: 1400, height: 900 });

  await galleryFilter.fill("");
  for (const name of ["Nora", "Grace Beach", "Ronnie"]) {
    await expect(galleries.getByRole("menuitem", { name, exact: true })).toBeVisible();
  }
  await galleryFilter.fill("zzzz");
  await expect(galleries.getByText("No match", { exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem", { name: "New gallery", exact: true })).toBeVisible();
  await expect(galleries.getByRole("menuitem")).toHaveCount(1);
  await galleryFilter.fill("grace");
  await galleries.getByRole("menuitem", { name: "Grace Beach", exact: true }).click();
  await expect(galleries).toBeVisible();
  await expect(galleries.getByRole("status")).toHaveText("Added 1 to Grace Beach");

  await panel.getByRole("button", { name: "Add to slot", exact: true }).click();
  const slots = panel.getByRole("menu", { name: "Add to slot" });
  const slotFilter = slots.getByRole("searchbox", { name: "Filter slots" });
  await expect(slotFilter).toBeFocused();
  await slotFilter.fill("gr");
  await expect(slots.getByRole("menuitem", { name: "Grace", exact: true })).toBeVisible();
  await expect(slots.getByRole("menuitem", { name: "Maya", exact: true })).toHaveCount(0);
  await expect(slots.getByRole("menuitem", { name: "Holds", exact: true })).toHaveCount(0);
  await slotFilter.fill("");
  await expect(slots.getByRole("menuitem", { name: "Maya", exact: true })).toBeVisible();
  await expect(slots.getByRole("menuitem", { name: "New slot…", exact: true })).toBeVisible();
  await slotFilter.fill("zzzz");
  await expect(slots.getByText("No match", { exact: true })).toBeVisible();
  await expect(slots.getByRole("menuitem", { name: "New slot…", exact: true })).toBeVisible();
  await slotFilter.fill("gr");
  await slots.getByRole("menuitem", { name: "Grace", exact: true }).click();
  await expect(slots).toBeVisible();
  await expect(slots.getByRole("status")).toHaveText("Added 1 file to Grace.");

  await panel.getByRole("button", { name: "Galleries", exact: true }).click();
  await panel.getByRole("button", { name: "Gallery to import into" }).click();
  const pick = panel.getByRole("menu", { name: "Gallery to import into" });
  const pickFilter = pick.getByRole("searchbox", { name: "Filter galleries" });
  await expect(pickFilter).toBeFocused();
  await pickFilter.fill("nora");
  await expect(pick.getByRole("menuitem", { name: /^Nora/ })).toBeVisible();
  await expect(pick.getByRole("menuitem", { name: /^Grace Beach/ })).toHaveCount(0);
  await expect(pick.getByRole("menuitem", { name: "New gallery", exact: true })).toHaveCount(0);
  await pickFilter.fill("zzzz");
  await expect(pick.getByText("No match", { exact: true })).toBeVisible();
  await pickFilter.fill("");
  await expect(pick.getByRole("menuitem", { name: "New gallery", exact: true })).toBeVisible();
  await pick.getByRole("menuitem", { name: /^Nora/ }).click();
  await expect(pick).toBeHidden();
  await expect(panel.getByRole("button", { name: "Gallery to import into" })).toHaveText("Nora");
});
