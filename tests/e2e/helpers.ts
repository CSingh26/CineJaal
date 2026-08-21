import { expect, type Page } from "@playwright/test";

export const SHOT_DIR = "artifacts/screenshots";

/** Wait until the dataset has loaded and the opening animation has settled. */
export async function boot(page: Page, path = "/") {
  await page.goto(path);
  // Generous: a loaded CI machine parses 3.3 MB of JSON slowly.
  await expect(page.locator(".boot")).toHaveAttribute("data-done", "true", { timeout: 120_000 });
  await expect(page.locator("canvas")).toBeVisible();
  // The camera eases into its opening fit; the renderer flags when it lands.
  await expect(page.locator(".canvas-wrap")).toHaveAttribute("data-camera", "settled", { timeout: 30_000 });
}

/** Pick an entity through the command palette, exactly as a reader would. */
export async function search(page: Page, query: string, expected?: string) {
  const field = page.getByRole("combobox", { name: "Search CineJaal" });
  await field.click();
  await field.fill(query);
  const results = page.locator(".search-result");
  await expect(results.first()).toBeVisible();
  const target = expected
    ? results.filter({ hasText: expected }).first()
    : results.first();
  await target.click();
  await expect(page.locator(".canvas-wrap")).toHaveAttribute("data-camera", "settled", { timeout: 30_000 });
}

export async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, animations: "disabled" });
}

/** Read the resolved value of an era CSS custom property. */
export function eraToken(page: Page, token: string) {
  return page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    token,
  );
}

/** Drag the timeline scrubber to a target year. */
export async function scrubTo(page: Page, year: number) {
  const track = page.locator(".timeline-track");
  const box = (await track.boundingBox())!;
  const min = 1970;
  const max = 2026;
  const t = (year - min) / (max - min);
  // The plot is inset from the track by its horizontal padding.
  const pad = 26;
  const x = box.x + pad + (box.width - pad * 2) * t;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(700);
}
