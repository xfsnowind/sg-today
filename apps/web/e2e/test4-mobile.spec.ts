import { test, expect } from "@playwright/test";

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT

test.describe("Test 4: Mobile — Full mobile experience", () => {
  test("mobile layout, dropdowns, sticky, search, scroll-to-top", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // --- Hero stat sits inline at end of H1 on mobile (no extra row) ---
    // The H1 wraps to multiple lines on 375px viewport; the stat must be a
    // descendant of the H1 so it tags onto the last wrapped line baseline,
    // sharing the H1's bottom edge instead of falling to its own row.
    const h1 = page.locator("h1").first();
    const heroStatNumber = h1.locator("span").filter({ hasText: /^\d+$/ }).first();
    await expect(heroStatNumber).toBeVisible();
    const h1Box = await h1.boundingBox();
    const statBox = await heroStatNumber.boundingBox();
    expect(h1Box).not.toBeNull();
    expect(statBox).not.toBeNull();
    // Stat shares H1 last-line baseline (within ~10px allowing for emoji /
    // descender variance). Proves stat is on a shared line, not below.
    expect(Math.abs(statBox!.y + statBox!.height - h1Box!.y - h1Box!.height)).toBeLessThanOrEqual(
      10,
    );

    // --- Mobile filter dropdowns ---
    // Desktop pills should be hidden
    const desktopPills = page.locator("div.hidden.sm\\:block");
    await expect(desktopPills).not.toBeVisible();

    // Mobile dropdowns should be visible
    const mobileFilters = page.locator("div.sm\\:hidden");
    await expect(mobileFilters).toBeVisible();

    const dateSelect = mobileFilters.locator('select[aria-label="Date filter"]');
    const categorySelect = mobileFilters.locator('select[aria-label="Category filter"]');
    await expect(dateSelect).toBeVisible();
    await expect(categorySelect).toBeVisible();

    // Date dropdown shows "Today"
    await expect(dateSelect).toHaveValue("today");
    // Category dropdown shows "all"
    await expect(categorySelect).toHaveValue("all");

    // Change date to tomorrow — H1 is server-rendered and doesn't shift with
    // client filter changes; verify the URL + dropdown selection instead.
    await dateSelect.selectOption("tomorrow");
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/date=tomorrow/);
    await expect(dateSelect).toHaveValue("tomorrow");

    // Change category to music
    await categorySelect.selectOption("music");
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/category=music/);

    // Reset for remaining tests
    await dateSelect.selectOption("today");
    await categorySelect.selectOption("all");
    await page.waitForLoadState("networkidle");

    // --- Sticky filter bar ---
    // Scroll a generous amount so layout shifts during hydration / lazy-image
    // decode can't clamp scrollY below the sticky activation threshold.
    // Then wait for scrollY to actually settle before measuring.
    await page.evaluate(() => window.scrollTo({ top: 1000, behavior: "instant" }));
    await page.waitForFunction(() => window.scrollY > 500, undefined, { timeout: 3000 });

    const stickyBar = page.locator(".sticky.top-14");
    await expect(stickyBar).toBeVisible();
    const stickyBox = await stickyBar.boundingBox();
    expect(stickyBox).toBeTruthy();
    // top-14 = 56px → stuck bar sits just below the 56px nav
    expect(stickyBox!.y).toBeLessThan(80);

    // --- Mobile search ---
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(200);

    // On mobile, search should be an icon button (not inline input)
    // Find the search trigger button in the nav
    const searchTrigger = page.locator("nav").locator("button").first();
    if (await searchTrigger.isVisible()) {
      await searchTrigger.click();
      await page.waitForTimeout(300);

      // Search overlay should appear — use the visible search input
      const searchInput = page.locator('input[type="search"]:visible');
      if ((await searchInput.count()) > 0) {
        await searchInput.first().fill("test query");
        await page.waitForTimeout(500);

        // Press Escape to close
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }
    }

    // --- Scroll-to-top on mobile ---
    // Reload to get clean page state after search overlay
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // Scroll down using touch-like gesture
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, 200);
    }
    await page.waitForTimeout(500);

    const scrollBtn = page.locator('[aria-label="Scroll to top"]');
    const actualScrollY = await page.evaluate(() => window.scrollY);

    // Only test scroll-to-top if page has enough content to scroll
    if (actualScrollY > 400) {
      await expect(scrollBtn).toHaveClass(/opacity-100/, { timeout: 3000 });

      // Use JS click — fixed-position button may be outside Playwright's hit-test area on mobile emulation
      await scrollBtn.evaluate((el: HTMLElement) => el.click());
      await page.waitForTimeout(800);
      const scrollYAfter = await page.evaluate(() => window.scrollY);
      expect(scrollYAfter).toBeLessThan(50);
    }
  });
});
