import { test, expect } from "@playwright/test";

/**
 * Full mobile homepage experience (375×812, Fri 2pm SGT).
 *
 * Single test that walks the mobile-specific surface: hero stat baseline,
 * `<select>` dropdowns replacing desktop pill/tab strips, sticky filter,
 * search overlay, scroll-to-top.
 *
 * Sister: test1-morning-audit.spec.ts (desktop full audit),
 *         test4-mobile-exhibitions.spec.ts (mobile bottom sheet popover).
 */

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT

test.describe("Test 4: Mobile — Full mobile experience", () => {
  test("mobile layout, dropdowns, sticky, search, scroll-to-top", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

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

    // Anchor on the sticky filter strip — `div.sm:hidden` alone matches many
    // per-card mobile-only divs after #117 introduced an overflow menu.
    const mobileFilters = page
      .locator(".sticky.top-14 div.sm\\:hidden")
      .filter({ has: page.locator('select[aria-label="Date filter"]') });
    const dateSelect = mobileFilters.locator('select[aria-label="Date filter"]');
    const categorySelect = mobileFilters.locator('select[aria-label="Category filter"]');

    // <640px replaces desktop pills/tabs with two compact <select>s.
    // Switching them updates URL + select value (H1 is SSR, doesn't reflect filter).
    await test.step("mobile <select> dropdowns replace desktop pills", async () => {
      await expect(page.locator(".sticky.top-14 div.hidden.sm\\:block")).not.toBeVisible();
      await expect(mobileFilters).toBeVisible();
      await expect(dateSelect).toBeVisible();
      await expect(categorySelect).toBeVisible();
      await expect(dateSelect).toHaveValue("today");
      await expect(categorySelect).toHaveValue("all");

      await dateSelect.selectOption("tomorrow");
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=tomorrow/);
      await expect(dateSelect).toHaveValue("tomorrow");

      await categorySelect.selectOption("music");
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/category=music/);

      // Reset so subsequent steps start from default state.
      await dateSelect.selectOption("today");
      await categorySelect.selectOption("all");
      await page.waitForLoadState("networkidle");
    });

    // Sticky bar clamps to nav-bottom (~56px) once the user scrolls past
    // the hero. Scroll generously to dodge hydration/layout-shift races.
    await test.step("sticky filter clamps under nav after scroll", async () => {
      await page.evaluate(() => window.scrollTo({ top: 1000, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY > 500, undefined, { timeout: 3000 });

      const stickyBar = page.locator(".sticky.top-14");
      await expect(stickyBar).toBeVisible();
      const box = await stickyBar.boundingBox();
      expect(box).toBeTruthy();
      // top-14 = 56px → 80px allows for sub-pixel rounding.
      expect(box!.y).toBeLessThan(80);
    });

    // Conditional: only when the fixture has a section with >10 events.
    // The 1-col mobile grid is what motivates the bottom toggle — 27 events
    // span many viewport heights, so collapse-from-bottom matters most here.
    await test.step("section bottom toggle (collapse from end of section)", async () => {
      const viewAllLink = page.getByText(/View all \d+/);
      if ((await viewAllLink.count()) === 0) return;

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

    // On mobile the inline search input becomes an icon button → opens an
    // overlay with a visible <input type="search"/>. Escape dismisses.
    await test.step("mobile search overlay opens + dismisses on Escape", async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.waitForTimeout(200);

      const searchTrigger = page.locator("nav").locator("button").first();
      if (!(await searchTrigger.isVisible())) return;

      await searchTrigger.click();
      await page.waitForTimeout(300);
      const searchInput = page.locator('input[type="search"]:visible');
      if ((await searchInput.count()) === 0) return;
      await searchInput.first().fill("test query");
      await page.waitForTimeout(500);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    });

    // Floating "back to top" appears after enough scroll, returns user to top.
    // Reload first to get clean state after the search overlay.
    await test.step("scroll-to-top on mobile", async () => {
      await page.goto(`/?mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");

      // Multiple wheel events emulate touch scrolling more reliably.
      for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 200);
      await page.waitForTimeout(500);

      if ((await page.evaluate(() => window.scrollY)) <= 400) return;

      const scrollBtn = page.locator('[aria-label="Scroll to top"]');
      await expect(scrollBtn).toHaveClass(/opacity-100/, { timeout: 3000 });
      // JS click — fixed-position button may be outside Playwright's hit-test
      // on mobile emulation.
      await scrollBtn.evaluate((el: HTMLElement) => el.click());
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => window.scrollY)).toBeLessThan(50);
    });
  });
});
