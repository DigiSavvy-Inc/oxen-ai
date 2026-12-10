import { expect, test } from "@playwright/test";

test("the model menu filters by name, and a click still selects", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Text → Image", exact: true }).click();
  await page.locator(".model-menu-trigger").first().click();
  const menu = page.getByRole("listbox", { name: "Model list" });
  const filter = page.getByRole("searchbox", { name: "Filter models" });
  await expect(filter).toBeFocused();
  await expect(menu.getByRole("option", { name: /FLUX\.2 Klein 4B/ })).toBeVisible();

  await filter.fill("seed");
  await expect(menu.getByRole("option", { name: /Seedream 5\.0 Lite/ }).first()).toBeVisible();
  await expect(menu.getByRole("option", { name: /GPT Image 2\.5 Flare/ })).toHaveCount(0);
  await expect(menu.getByRole("option", { name: /FLUX\.2 Klein 4B/ })).toHaveCount(0);
  await expect(menu).toBeVisible();
  await page.locator(".model-menu-pop").screenshot({ path: "e2e/.state/model-name-filter.png" });

  await filter.fill("");
  await expect(menu.getByRole("option", { name: /FLUX\.2 Klein 4B/ })).toBeVisible();
  await expect(menu.getByRole("option", { name: /GPT Image 2\.5 Flare/ })).toBeVisible();

  await filter.fill("zzzz");
  await expect(menu.getByText("No match", { exact: true })).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(0);

  await filter.fill("flare");
  await menu.getByRole("option", { name: /GPT Image 2\.5 Flare/ }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator(".model-menu-trigger").first()).toContainText("GPT Image 2.5 Flare");
});
