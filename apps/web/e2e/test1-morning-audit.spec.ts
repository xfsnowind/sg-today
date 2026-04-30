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
    // H1 is now server-rendered by HeroSummary and reflects the page route,
    // not the live filter state. mockDate-derived dateLabel suffixes that used
    // to live in the H1 moved into the sticky pill row.
    const h1 = page.locator("h1");
    await expect(h1).toContainText("What's on in Singapore");
    await expect(h1).toContainText("today");

    // Hero stat sits inline at the H1's right end (single-line hero on
    // desktop, end of the last wrapped line on mobile). Stat is rendered as
    // a descendant of the H1 so it shares the heading's last-line baseline
    // regardless of viewport.
    const heroBody = (await page.locator("body").textContent()) ?? "";
    expect(heroBody).toMatch(/\d+\s+events|No events today/);
    const heroStatNumber = h1.locator("span").filter({ hasText: /^\d+$/ }).first();
    await expect(heroStatNumber).toBeVisible();
    const h1Box = await h1.boundingBox();
    const statBox = await heroStatNumber.boundingBox();
    expect(h1Box).not.toBeNull();
    expect(statBox).not.toBeNull();
    expect(Math.abs(statBox!.y + statBox!.height - h1Box!.y - h1Box!.height)).toBeLessThanOrEqual(
      8,
    );
    // On desktop the H1 fits on one line, so the stat is decisively to its right.
    expect(statBox!.x).toBeGreaterThan(h1Box!.x + h1Box!.width / 2);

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
    // Visible tabs (real buttons) plus any items in the "More" overflow menu.
    // The CategoryTabs component collapses tabs that don't fit into the row
    // into a "More ▾" dropdown, so the visible count varies with viewport.
    const tabs = filterSection.locator('div.hidden.sm\\:block [role="tab"]');
    const visibleTabTexts = await tabs.allTextContents();
    const moreBtn = filterSection
      .locator("div.hidden.sm\\:block button")
      .filter({ hasText: /More/ });
    let allTabTexts = visibleTabTexts;
    if (await moreBtn.isVisible()) {
      await moreBtn.click();
      const overflowItems = await filterSection
        .locator('[role="menu"], div.absolute.right-0 button')
        .allTextContents();
      allTabTexts = [...visibleTabTexts, ...overflowItems];
      // close the menu
      await page.keyboard.press("Escape");
    }
    const joined = allTabTexts.join("|");
    expect(joined).toContain("All");
    expect(joined).toContain("Music & Nightlife");
    expect(joined).toContain("Arts & Culture");
    expect(joined).toContain("Others");

    // "All" tab is active (always visible — first slot, never overflows)
    const allTab = tabs.filter({ hasText: /All/ }).first();
    await expect(allTab).toHaveAttribute("aria-selected", "true");

    // --- Time-of-day sections ---
    // No "Ended" badge at 8am
    const endedBadges = page.getByText("Ended", { exact: true });
    await expect(endedBadges).toHaveCount(0);

    // --- Exhibitions & Attractions ---
    const exhibitionsSection = page.locator("section[aria-label='Exhibitions and Attractions']");
    if (await exhibitionsSection.isVisible()) {
      // Header now reads "X of Y open now" or "Y attractions · all closed for today"
      const openCount = page.getByText(/\d+ of \d+ open now|all closed for today/);
      await expect(openCount).toBeVisible();
    }

    // --- Nav logo aligns with hero H1 / sticky filter bar on the left edge ---
    // Nav used a different container (max-w-[1280px] px-6) than the hero and
    // sticky bar (max-w-[1200px] px-4 sm:px-10), so the SGtoday logo's left
    // edge sat ~56px inboard of the H1's left edge on desktop.
    const logoBox = await page.locator("nav a[href='/']").first().boundingBox();
    const heroH1Box = await page.locator("h1").first().boundingBox();
    expect(logoBox).not.toBeNull();
    expect(heroH1Box).not.toBeNull();
    expect(Math.abs(logoBox!.x - heroH1Box!.x)).toBeLessThanOrEqual(2);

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

    // --- No horizontal page scroll ---
    // Filter measurement ghosts (DatePills/CategoryTabs) used absolute+left:0
    // without ancestor overflow clipping, so their natural widths leaked into
    // document.scrollWidth and triggered an unwanted horizontal scrollbar.
    const horizOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    expect(horizOverflow.scrollW).toBeLessThanOrEqual(horizOverflow.clientW);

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
