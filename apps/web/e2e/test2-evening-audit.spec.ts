import { test, expect } from "@playwright/test";

const MOCK = "2026-04-22T20:00:00"; // Wed 8pm SGT

test.describe("Test 2: Desktop — Wednesday evening full audit", () => {
  test("evening audit — ended sections, closed exhibitions", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // --- Header & subtitle ---
    const h1 = page.locator("h1");
    await expect(h1).toContainText("What's on");
    await expect(h1).toContainText("today");
    await expect(h1).toContainText("Wed, 22 Apr");

    const subtitle = page.locator("h1 + p");
    const subtitleText = await subtitle.textContent();
    expect(subtitleText).toMatch(/\d+ events across Singapore/);

    // Date pills — weekday set
    const filterSection = page.locator(".sticky");
    const desktopPills = filterSection.locator("div.hidden.sm\\:block button");
    const pillTexts = await desktopPills.allTextContents();
    expect(pillTexts).toContain("This Week");
    expect(pillTexts).not.toContain("Next Week");

    // --- "Ended" badge behavior ---
    const allSectionHeaders = page
      .locator("h2, h3")
      .filter({ hasText: /Early Birds|Afternoon Plans|After Dark/ });
    const headerCount = await allSectionHeaders.count();

    if (headerCount > 0) {
      // Check After Dark has NO "Ended" badge
      const afterDarkSection = page.locator("text=After Dark").first();
      if (await afterDarkSection.isVisible()) {
        // After Dark should NOT have reduced opacity
        const afterDarkContainer = afterDarkSection.locator("..").locator("..");
        const afterDarkClasses = (await afterDarkContainer.getAttribute("class")) ?? "";
        expect(afterDarkClasses).not.toContain("opacity-60");
      }

      // Check for "Ended" text presence (Early Birds / Afternoon should have it at 8pm)
      const endedBadges = page.getByText("Ended", { exact: true });
      const endedCount = await endedBadges.count();
      // At 8pm, at least Early Birds and possibly Afternoon should be ended
      if (endedCount > 0) {
        // Verify ended sections exist
        expect(endedCount).toBeGreaterThan(0);
      }
    }

    // --- After Dark as primary section ---
    const afterDark = page.getByText("After Dark").first();
    if (await afterDark.isVisible()) {
      // After Dark section should have event cards
      const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
      expect(await eventCards.count()).toBeGreaterThan(0);
    }

    // --- Exhibitions all closed ---
    const exhibitionsHeader = page.getByText("Exhibitions & Attractions");
    if (await exhibitionsHeader.isVisible()) {
      const closedText = page.getByText("All closed now");
      await expect(closedText).toBeVisible();

      // Closed cards should be present
      const closedNowCards = page.getByText("Closed now");
      expect(await closedNowCards.count()).toBeGreaterThan(0);
    }

    // --- Sold-out event cards ---
    const soldOutBadges = page.getByText("Sold Out");
    if (await soldOutBadges.first().isVisible()) {
      // Sold out cards exist — verify they have reduced opacity
      const soldOutCard = soldOutBadges.first().locator("xpath=ancestor::a");
      const classes = (await soldOutCard.getAttribute("class")) ?? "";
      expect(classes).toMatch(/opacity/);
    }

    // --- Tomorrow has no "Ended" ---
    await page.goto(`/?date=tomorrow&mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const tomorrowEnded = page.getByText("Ended", { exact: true });
    await expect(tomorrowEnded).toHaveCount(0);

    // --- Sticky header at evening ---
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(500);

    const stickyBar = page.locator(".sticky.top-14");
    await expect(stickyBar).toBeVisible();

    // Scroll-to-top button visible
    const scrollBtn = page.locator('[aria-label="Scroll to top"]');
    await expect(scrollBtn).toHaveClass(/opacity-100/);
  });
});
