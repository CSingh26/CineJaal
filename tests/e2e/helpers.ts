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

/**
 * Move the timeline scrubber to a target year.
 *
 * Dispatched inside the page rather than through the automation channel: the
 * scrub-heavy tests otherwise spend their whole budget on CDP round trips.
 */
export async function scrubTo(page: Page, year: number) {
  await page.evaluate((target) => {
    const track = document.querySelector(".timeline-track") as HTMLElement;
    const plot = document.querySelector(".timeline-plot") as HTMLElement;
    const rect = plot.getBoundingClientRect();
    const t = (target - 1970) / (2026 - 1970);
    const x = rect.left + rect.width * t;
    const y = rect.top + rect.height / 2;
    track.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse",
      clientX: x, clientY: y, buttons: 1,
    }));
    window.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y,
    }));
  }, year);
  await expect(page.locator(".timeline-track")).toHaveAttribute("aria-valuenow", String(year));
}
