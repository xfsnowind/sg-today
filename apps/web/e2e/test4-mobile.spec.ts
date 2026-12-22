import { test, expect } from "@playwright/test";
import { refetched } from "./gate";

/**
 * Full mobile homepage experience (375×812, Fri 2pm SGT).
 *
 * Single test that walks the mobile-specific surface: hero stat baseline,
 * `<select>` dropdowns replacing desktop pill/tab strips, sticky filter,
 * section bottom toggle, scroll-to-top.
 *
 * Sister: test1-morning-audit.spec.ts (desktop full audit),
 *         test4-mobile-exhibitions.spec.ts (mobile bottom sheet popover).
 */

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT

test.describe("Test 4: Mobile — Full mobile experience", () => {
  test("mobile layout, dropdowns, sticky, section toggle, scroll-to-top", async ({ page }) => {
    await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

    // The H1 wraps to multiple lines on 375px. Stat is a descendant of the
    // H1 → must share the last wrapped line's baseline (not fall to its own
    // row). 10px tolerance covers emoji + descender variance.
    await test.step("hero stat sits on H1 last-line baseline", async () => {
      const h1 = page.locator("h1").first();
      const stat = h1.locator("span").filter({ hasText: /^\d+$/ }).first();
      await expect(stat).toBeVisible();
      const h1Box = await h1.boundingBox();
      const statBox = await stat.boundingBox();
      expect(h1Box && statBox).toBeTruthy();
      expect(Math.abs(statBox!.y + statBox!.height - h1Box!.y - h1Box!.height)).toBeLessThanOrEqual(
        10,
      );
    });

    const dateSelect = page.getByLabel("Date filter");
    const categorySelect = page.getByLabel("Category filter");

    // <640px replaces desktop pills/tabs with two compact <select>s.
    // Switching them updates URL + select value (H1 is SSR, doesn't reflect filter).
    await test.step("mobile <select> dropdowns replace desktop pills", async () => {
      await expect(
        page.getByRole("tablist", { name: "Event categories", includeHidden: true }),
      ).toBeHidden();
      await expect(dateSelect).toBeVisible();
      await expect(categorySelect).toBeVisible();
      await expect(dateSelect).toHaveValue("today");
      await expect(categorySelect).toHaveValue("all");

      await refetched(page, () => dateSelect.selectOption("tomorrow"));
      await expect(page).toHaveURL(/date=tomorrow/);
      await expect(dateSelect).toHaveValue("tomorrow");

      await refetched(page, () => categorySelect.selectOption("music"));
      await expect(page).toHaveURL(/category=music/);

      // Reset so subsequent steps start from default state.
      await refetched(page, () => dateSelect.selectOption("today"));
      await refetched(page, () => categorySelect.selectOption("all"));
    });

    // The filter row clamps to nav-bottom (56px) once the user scrolls past
    // the hero, so the date <select> stays just under the nav.
    await test.step("sticky filter clamps under nav after scroll", async () => {
      await page.evaluate(() => window.scrollTo({ top: 1000, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY > 500, undefined, { timeout: 3000 });

      const box = await dateSelect.boundingBox();
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThanOrEqual(56);
      expect(box!.y).toBeLessThan(100);
    });

    // A Friday afternoon has a section with >10 events. The 1-col mobile grid
    // is what motivates the bottom toggle — 27 events span many viewport
    // heights, so collapse-from-bottom matters most here.
    await test.step("section bottom toggle (collapse from end of section)", async () => {
      const viewAllLink = page.getByText(/View all \d+/);
      await expect(viewAllLink.first()).toBeVisible();

      const bottomMore = page.getByRole("button", { name: /Show \d+ more events?/ });
      await bottomMore.first().scrollIntoViewIfNeeded();
      await expect(bottomMore.first()).toBeVisible();

      // Tap to expand. Bottom button swaps to aria-label "Collapse <label>"
      // (visible text still "Show less" — the aria-label disambiguates it
      // from the top header button for AT).
      await bottomMore.first().tap();
      const bottomCollapse = page.getByRole("button", { name: /^Collapse / });
      await bottomCollapse.first().scrollIntoViewIfNeeded();
      await expect(bottomCollapse.first()).toBeVisible();

      // Tap to collapse. After commit the section shrinks back to 10 cards
      // and the "View all" link reappears in the header.
      await bottomCollapse.first().tap();
      await expect(viewAllLink.first()).toBeVisible();
    });

    // Floating "back to top" appears past 500px of scroll, returns the user
    // to top. Reload first for a clean state, drive the scroll absolutely and
    // read the rendered opacity rather than the class that sets it.
    await test.step("scroll-to-top on mobile", async () => {
      await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));
      const scrollBtn = page.getByRole("button", { name: "Scroll to top" });
      await expect(scrollBtn).toHaveCSS("opacity", "0");

      await page.evaluate(() => window.scrollTo(0, 800));
      await expect(scrollBtn).toHaveCSS("opacity", "1");
      // JS click — fixed-position button may be outside Playwright's hit-test
      // on mobile emulation.
      await scrollBtn.evaluate((el: HTMLElement) => el.click());
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50);
      await expect(scrollBtn).toHaveCSS("opacity", "0");
    });
  });
});
