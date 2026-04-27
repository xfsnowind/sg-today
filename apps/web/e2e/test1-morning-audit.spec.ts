import { test, expect } from "@playwright/test";

const MOCK = "2026-04-24T08:00:00"; // Fri 8am SGT

test.describe("Test 1: Desktop — Weekday morning full page audit", () => {
  test("full morning audit", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // --- Nav bar ---
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav).toBeVisible();
    await expect(nav.locator('a[href="/"]')).toBeVisible(); // logo link
    await expect(nav.locator('input[type="search"]')).toBeVisible(); // inline search
    await expect(nav.locator('a[href="/feedback"]')).toBeVisible();

    // --- Header ---
    const h1 = page.locator("h1");
    await expect(h1).toContainText("What's on");
    await expect(h1).toContainText("today");
    await expect(h1).toContainText("Fri, 24 Apr");

    const subtitle = page.locator("h1 + p");
    const subtitleText = await subtitle.textContent();
    expect(subtitleText).toMatch(/\d+ events across Singapore|Discover events across Singapore/);

    // --- Date pills (weekday set) ---
    const filterSection = page.locator(".sticky");

    // On desktop, pills are visible (not select dropdowns)
    const desktopPills = filterSection.locator("div.hidden.sm\\:block button");
    const pillTexts = await desktopPills.allTextContents();
    expect(pillTexts).toContain("Today");
    expect(pillTexts).toContain("Tomorrow");
    expect(pillTexts).toContain("This Weekend");
    expect(pillTexts).toContain("This Week");
    expect(pillTexts).toContain("Past Events");
    expect(pillTexts).not.toContain("Next Week");

    // Today pill is active (orange gradient)
    const todayPill = desktopPills.filter({ hasText: /^Today$/ });
    await expect(todayPill).toHaveClass(/from-\[var\(--color-orange\)\]/);

    // --- Category tabs ---
    const tabs = filterSection.locator('div.hidden.sm\\:block [role="tab"]');
    const tabTexts = await tabs.allTextContents();
    expect(tabTexts.length).toBe(8);
    expect(tabTexts.join("|")).toContain("All");
    expect(tabTexts.join("|")).toContain("Music & Nightlife");
    expect(tabTexts.join("|")).toContain("Arts & Culture");
    expect(tabTexts.join("|")).toContain("Others");

    // "All" tab is active
    const allTab = tabs.filter({ hasText: /All/ }).first();
    await expect(allTab).toHaveAttribute("aria-selected", "true");

    // --- Time-of-day sections ---
    // No "Ended" badge at 8am
    const endedBadges = page.getByText("Ended", { exact: true });
    await expect(endedBadges).toHaveCount(0);

    // --- Exhibitions & Attractions ---
    const exhibitionsHeader = page.getByText("Exhibitions & Attractions");
    if (await exhibitionsHeader.isVisible()) {
      // Check for "open now" count
      const openCount = page.getByText(/\d+ open now|All closed now/);
      await expect(openCount).toBeVisible();
    }

    // --- Event card structure (conditional on data) ---
    const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
    const cardCount = await eventCards.count();

    if (cardCount > 0) {
      const firstCard = eventCards.first();
      // Title exists
      await expect(firstCard.locator("h3, h4").first()).toBeVisible();

      // --- Section collapse/expand ---
      const viewAllLink = page.getByText(/View all \d+/);
      if (await viewAllLink.first().isVisible()) {
        const link = viewAllLink.first();
        await link.click();
        // After expand, "Show less" should appear
        await expect(page.getByText("Show less").first()).toBeVisible();
        await page.getByText("Show less").first().click();
      }
    }

    // --- Sticky header ---
    const stickyBar = page.locator(".sticky.top-14");
    await expect(stickyBar).toBeVisible();

    // Only test stuck position if page has enough content to scroll
    await page.evaluate(() => {
      window.scrollTo({ top: 500, behavior: "instant" });
      window.dispatchEvent(new Event("scroll"));
    });
    await page.waitForTimeout(300);

    const scrolledY = await page.evaluate(() => window.scrollY);
    if (scrolledY > 300) {
      const stickyBox = await stickyBar.boundingBox();
      expect(stickyBox).toBeTruthy();
      // Should be near top (nav height ~56px)
      expect(stickyBox!.y).toBeLessThan(70);
    }

    // --- Scroll-to-top button ---
    const scrollBtn = page.locator('[aria-label="Scroll to top"]');
    // Scroll triggers via mouse wheel to ensure scroll events fire
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(500);

    // Only check scroll-to-top if page has enough content to scroll
    const scrollY = await page.evaluate(() => window.scrollY);
    if (scrollY > 400) {
      await expect(scrollBtn).toHaveClass(/opacity-100/);

      await scrollBtn.click();
      await page.waitForTimeout(800);
      const scrollYAfter = await page.evaluate(() => window.scrollY);
      expect(scrollYAfter).toBeLessThan(50);

      // Button should be hidden again
      await expect(scrollBtn).toHaveClass(/opacity-0/);
    }
  });
});
