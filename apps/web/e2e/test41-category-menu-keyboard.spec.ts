/**
 * Home category "More" menu by keyboard (desktop, narrow window). Tier-3 case
 * E2E-47.
 *
 * At 700px the category tabs overflow into "More ▾". The menu opens on Enter,
 * its items are reachable with Tab, and Enter on one selects it. The button
 * announces aria-haspopup="menu", whose keyboard contract is the arrow keys,
 * and they do nothing today: see the test.fail below.
 *
 * Sister: test3-filters-search-modal.spec.ts (category clicks and URL sync).
 */
import { test, expect, type Page } from "@playwright/test";

const CATEGORY_IDS: Record<string, string> = {
  "Music & Nightlife": "music",
  "Arts & Culture": "arts",
  "Food & Drink": "food",
  "Sports & Fitness": "sports",
  "Family & Kids": "family",
  Tech: "tech",
  "Workshops & Classes": "workshops",
  Others: "others",
};

test.use({ viewport: { width: 700, height: 800 } });

async function openMoreByKeyboard(page: Page) {
  // The button does nothing before hydration. The events read fires from an
  // effect of the render after it.
  const hydrated = page.waitForRequest(/\/rest\/v1\/events\?/);
  await page.goto("/");
  await hydrated;
  const more = page
    .getByRole("tablist", { name: "Event categories" })
    .getByRole("button", { name: /^More/ });
  await expect(more).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  return more;
}

test.describe("category More menu by keyboard", () => {
  test("Enter opens it, Tab reaches an item, Enter selects it", async ({ page }) => {
    const more = await openMoreByKeyboard(page);

    await page.keyboard.press("Tab");
    const label = (await page.evaluate(() => document.activeElement?.textContent ?? "")).replace(
      /^\P{L}+/u,
      "",
    );
    const id = CATEGORY_IDS[label];
    expect(id, `focused item "${label}" is a category`).toBeDefined();

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`[?&]category=${id}(&|$)`));
    await expect(page.getByRole("tab", { selected: true })).toContainText(label);
    await expect(more).toHaveAttribute("aria-expanded", "false");
  });

  // category-tabs.tsx renders the menu as plain buttons with no role="menu"
  // and no key handler, so ArrowDown leaves focus on "More". Remove the
  // annotation when the menu follows the menu-button keyboard pattern.
  test("ArrowDown moves focus into the open menu", async ({ page }) => {
    test.fail(true, "the More menu has no arrow-key handling");
    const more = await openMoreByKeyboard(page);
    await page.keyboard.press("ArrowDown");
    await expect(more).not.toBeFocused();
    const label = (await page.evaluate(() => document.activeElement?.textContent ?? "")).replace(
      /^\P{L}+/u,
      "",
    );
    expect(CATEGORY_IDS[label]).toBeDefined();
  });
});
