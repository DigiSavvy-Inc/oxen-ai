import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FIXTURES = join(import.meta.dirname, "fixtures");
const MODEL = {
  id: "e2e-sections-reference-to-video",
  display_name: "E2E Sections",
  endpoint: "/videos/generate",
  capabilities: { input: ["text", "image", "audio"], output: ["video"] },
};

/** A model that takes four images and three voices. The local Studio has no Oxen key, so it is answered here. */
async function sectionsModel(page: Page) {
  await page.route("**/api/auth/me", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ json: { user: { ...body.user, hasOxenKey: true } } });
  });
  await page.route(/\/api\/models(\?.*)?$/, (route) =>
    route.fulfill({ json: { mode: "reference-to-video", models: [MODEL] } }),
  );
  await page.route(`**/api/models/${MODEL.id}`, (route) =>
    route.fulfill({
      json: {
        model: MODEL,
        controls: {
          modelId: MODEL.id,
          aspectRatios: null,
          duration: null,
          seed: false,
          generateAudio: false,
          quality: null,
          resolution: null,
          outputFormat: null,
          background: null,
          mentions: false,
          pricing: null,
          slots: [
            { field: "input_images", kind: "image", required: false, maxItems: 4, asArray: true },
            { field: "input_audios", kind: "audio", required: false, maxItems: 3, asArray: true },
          ],
        },
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Image → Video", exact: true }).click();
  await page.locator(".model-menu-trigger").first().click();
  const controls = page.waitForResponse((res) => res.url().endsWith(`/api/models/${MODEL.id}`));
  await page.getByRole("option", { name: /E2E Sections/ }).click();
  await controls;
}

/** Images and voices interleaved, the way a real shot gets built up. */
async function attachMixed(page: Page) {
  const tone = readFileSync(join(FIXTURES, "tone.mp3"));
  const tile = (n: number) => readFileSync(join(FIXTURES, `tile-${n}.png`));
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: "alpha.png", mimeType: "image/png", buffer: tile(1) },
    { name: "voice-one.mp3", mimeType: "audio/mpeg", buffer: tone },
    { name: "beta.png", mimeType: "image/png", buffer: tile(2) },
    { name: "voice-two.mp3", mimeType: "audio/mpeg", buffer: tone },
    { name: "gamma.png", mimeType: "image/png", buffer: tile(3) },
  ]);
}

const section = (page: Page, label: string) => page.locator(`.attach-section[aria-label="${label}"]`);
const chipsIn = (page: Page, label: string) => section(page, label).locator(".attach-chip");

async function boxes(page: Page, label: string, edge: "x" | "width"): Promise<number[]> {
  const chips = chipsIn(page, label);
  const out: number[] = [];
  for (let i = 0; i < (await chips.count()); i++) {
    const box = await chips.nth(i).boundingBox();
    if (box) out.push(Math.round(box[edge]));
  }
  return out;
}

test("attached media is grouped by kind, in order, each counted against the model's limit", async ({ page }) => {
  await sectionsModel(page);
  await attachMixed(page);

  const sections = page.locator(".attach-section");
  await expect(sections).toHaveCount(2);
  await expect(sections.nth(0)).toHaveAttribute("aria-label", "Images");
  await expect(sections.nth(1)).toHaveAttribute("aria-label", "Audio");
  await expect(section(page, "Images").locator(".attach-section-head")).toHaveText(/Images\s*3 of 4/);
  await expect(section(page, "Audio").locator(".attach-section-head")).toHaveText(/Audio\s*2 of 3/);
  await expect(page.locator(".attach-section-note")).toHaveCount(0);

  await expect(chipsIn(page, "Images")).toHaveCount(3);
  await expect(chipsIn(page, "Audio")).toHaveCount(2);
  await expect(chipsIn(page, "Audio").nth(0).locator(".attach-chip-token")).toHaveText("Audio 1");
  await expect(chipsIn(page, "Audio").nth(0)).toContainText("voice-one.mp3");

  // Chips in a section share one width so rows line up.
  const widths = await boxes(page, "Images", "width");
  expect(new Set(widths).size).toBe(1);
});

test("dragging reorders inside a section and leaves the other kind's numbers alone", async ({ page }) => {
  await sectionsModel(page);
  await attachMixed(page);
  const images = chipsIn(page, "Images");
  const voices = chipsIn(page, "Audio");
  await expect(images).toHaveCount(3);

  // Last image to the front.
  await images.nth(2).dragTo(images.nth(0), { targetPosition: { x: 4, y: 10 } });
  await expect(images.nth(0)).toContainText("gamma.png");
  await expect(images.nth(0).locator(".attach-chip-token")).toHaveText("Image 1");
  await expect(images.nth(1)).toContainText("alpha.png");
  await expect(images.nth(1).locator(".attach-chip-token")).toHaveText("Image 2");
  await expect(images.nth(2)).toContainText("beta.png");
  await expect(images.nth(2).locator(".attach-chip-token")).toHaveText("Image 3");

  await expect(voices.nth(0)).toContainText("voice-one.mp3");
  await expect(voices.nth(0).locator(".attach-chip-token")).toHaveText("Audio 1");
  await expect(voices.nth(1)).toContainText("voice-two.mp3");
  await expect(voices.nth(1).locator(".attach-chip-token")).toHaveText("Audio 2");

  // A voice dropped on an image does not cross into the Images section.
  await voices.nth(1).dragTo(images.nth(0), { targetPosition: { x: 4, y: 10 } });
  await expect(images).toHaveCount(3);
  await expect(voices).toHaveCount(2);
  await expect(voices.nth(1)).toContainText("voice-two.mp3");
  await expect(images.nth(0)).toContainText("gamma.png");
});

// #112: on a phone the references are one short strip of chips, so they leave room for the prompt.
test("on a phone the references are one strip of short chips and only the strip scrolls sideways", async ({ page }) => {
  await sectionsModel(page);
  await attachMixed(page);
  await expect(chipsIn(page, "Images")).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });

  const chips = page.locator(".attach-chip");
  const tops: number[] = [];
  for (let i = 0; i < (await chips.count()); i++) {
    const box = (await chips.nth(i).boundingBox())!;
    tops.push(Math.round(box.y));
    expect(box.height, "a chip is about a finger tall").toBeGreaterThanOrEqual(44);
    expect(box.height, "a chip is not a tall row").toBeLessThanOrEqual(48);
  }
  expect(new Set(tops).size, "every chip sits in one row").toBe(1);
  // The row's controls live in the chip's sheet, not on the chip.
  await expect(chips.first().getByRole("button", { name: "Remove" })).toBeHidden();

  // The test project is typed for Node, so the element shape is named here.
  type Scroller = { scrollWidth: number; clientWidth: number };
  const sideways = (node: Scroller) => node.scrollWidth - node.clientWidth;
  expect(await page.locator(".attach-preview").evaluate(sideways)).toBeLessThanOrEqual(0);
  expect(await page.locator("html").evaluate(sideways)).toBeLessThanOrEqual(0);
});

test("on a phone tapping a chip opens its sheet: name, play, move, remove, and Esc closes only the sheet", async ({ page }) => {
  await sectionsModel(page);
  await attachMixed(page);
  await expect(chipsIn(page, "Images")).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.getByRole("button", { name: "Open Image 1" }).click();
  const sheet = page.getByRole("dialog", { name: "Image 1" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toBeFocused();
  await expect(sheet).toContainText("alpha.png");
  const tabBar = (await page.getByRole("navigation", { name: "Studio" }).boundingBox())!;
  const box = (await sheet.boundingBox())!;
  expect(box.y + box.height, "the sheet ends above the tab bar").toBeLessThanOrEqual(tabBar.y + 0.5);

  // Move later stands in for dragging on a touch screen; the sheet follows its file.
  await expect(sheet.getByRole("button", { name: "Move earlier" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Move later" }).click();
  await expect(chipsIn(page, "Images").nth(1)).toContainText("alpha.png");
  await expect(page.getByRole("dialog", { name: "Image 2" })).toContainText("alpha.png");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Image 2" })).toBeHidden();
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeVisible();

  // Audio has a player in its sheet, and Remove takes the file off and closes the sheet.
  await page.getByRole("button", { name: "Open Audio 2" }).click();
  const voice = page.getByRole("dialog", { name: "Audio 2" });
  await expect(voice.locator("audio")).toHaveCount(1);
  await voice.getByRole("button", { name: "Remove" }).click();
  await expect(voice).toBeHidden();
  await expect(chipsIn(page, "Audio")).toHaveCount(1);
});

test("on a phone the chip strip has no section headings and each tap target is the full chip", async ({ page }) => {
  await sectionsModel(page);
  await attachMixed(page);
  await expect(chipsIn(page, "Images")).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });

  await expect(page.locator(".attach-section-head:visible")).toHaveCount(0);
  const chip = (await chipsIn(page, "Images").first().boundingBox())!;
  const target = (await page.getByRole("button", { name: "Open Image 1" }).boundingBox())!;
  expect(target.height, "the tap target is at least 44px").toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(chip.height);
});

test("on a phone two files with one name open one sheet, Tab stays in it, and Esc closes only it", async ({ page }) => {
  await sectionsModel(page);
  const tile = (n: number) => readFileSync(join(FIXTURES, `tile-${n}.png`));
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: "same.png", mimeType: "image/png", buffer: tile(1) },
    { name: "same.png", mimeType: "image/png", buffer: tile(2) },
  ]);
  await expect(chipsIn(page, "Images")).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.getByRole("button", { name: "Open Image 2" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  const sheet = page.getByRole("dialog", { name: "Image 2" });
  await expect(sheet.getByRole("button", { name: "Move earlier" })).toBeEnabled();

  // Twenty presses either way never leave the sheet.
  const inSheet = page.locator(".ref-sheet:focus, .ref-sheet :focus");
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    await expect(inSheet).toHaveCount(1);
  }
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Shift+Tab");
    await expect(inSheet).toHaveCount(1);
  }

  await sheet.getByRole("button", { name: "Move earlier" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Image 1" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /Describe the shot/ })).toBeVisible();
});

test("in a project, dragging a chip reorders the project's references and saves it", async ({ page }) => {
  const { project } = (await (await page.request.post("/api/projects", { data: { name: "Drag order" } })).json()) as {
    project: { id: string };
  };
  // Reordering can ask whether the prompt's mentions should follow. Say yes.
  page.on("dialog", (dialog) => void dialog.accept());
  await sectionsModel(page);
  await page.getByRole("navigation", { name: "Studio" }).getByRole("button", { name: "Projects" }).click();
  await page.getByText("Drag order", { exact: true }).first().click();
  // Opening a project loads it in the background. Acting before its header shows races that load.
  await expect(page.locator("button.project-new-job:visible").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".model-menu-trigger").first()).toContainText(MODEL.display_name);

  await page.locator('input[type="file"]').first().setInputFiles(
    ["first.png", "second.png", "third.png"].map((name, index) => ({
      name,
      mimeType: "image/png",
      buffer: readFileSync(join(FIXTURES, `tile-${index + 1}.png`)),
    })),
  );
  const images = section(page, "Images").locator(".attach-chip");
  await expect(images).toHaveCount(3);
  await expect(images.nth(0)).toContainText("first.png");

  const savedOrder = async () => {
    const body = (await (await page.request.get(`/api/projects/${project.id}`)).json()) as {
      project: { cast: { name: string }[] };
    };
    return body.project.cast.map((entry) => entry.name);
  };
  await expect.poll(savedOrder).toEqual(["first.png", "second.png", "third.png"]);

  await images.nth(2).dragTo(images.nth(0), { targetPosition: { x: 4, y: 10 } });
  await expect(images.nth(0)).toContainText("third.png");
  await expect(images.nth(0)).toContainText("Image 1");
  await expect.poll(savedOrder).toEqual(["third.png", "first.png", "second.png"]);
});
