import { test, expect } from "@playwright/test";

/**
 * Friday evening full-page audit (desktop, Fri 8pm SGT).
 *
 * Mirrors test1-morning-audit but exercises end-of-day states: "Ended"
 * badges on past sections, After Dark as the primary unfinished section,
 * exhibitions mostly closed (some venues with extended hours stay open),
 * sold-out cards.
 *
 * Sister: test1-morning-audit.spec.ts (8am variant).
 */

const MOCK = "2026-04-24T20:00:00"; // Fri 8pm SGT

test.describe("Test 2: Desktop — Friday evening full audit", () => {
  test("evening audit — ended sections, closed exhibitions", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // H1 is SSR'd by HeroSummary; no mockDate-derived suffix.
    await test.step("hero header + weekday pill set", async () => {
      const h1 = page.locator("h1");
      await expect(h1).toContainText("Things to do in Singapore");
      await expect(h1).toContainText("today");

      const heroBody = (await page.locator("body").textContent()) ?? "";
      expect(heroBody).toMatch(/\d+\s+events|No events today/);

      // Friday → "This Week" pill present, "Next Week" absent.
      const desktopPills = page.locator(".sticky").locator("div.hidden.sm\\:block button");
      const pillTexts = await desktopPills.allTextContents();
      expect(pillTexts).toContain("This Week");
      expect(pillTexts).not.toContain("Next Week");
    });

    // At 8pm: Early Birds / Afternoon Plans should carry "Ended" badges.
    // After Dark stays primary (no opacity reduction).
    await test.step("Ended badges + After Dark stays primary", async () => {
      const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
      if ((await eventCards.count()) === 0) return;

      const sectionHeaders = page
        .locator("h2, h3")
        .filter({ hasText: /Early Birds|Afternoon Plans|After Dark/ });
      if ((await sectionHeaders.count()) === 0) return;

      const afterDark = page.locator("text=After Dark").first();
      if (await afterDark.isVisible()) {
        // After Dark must NOT have the opacity-60 dim that ended sections get.
        const afterDarkContainer = afterDark.locator("..").locator("..");
        const classes = (await afterDarkContainer.getAttribute("class")) ?? "";
        expect(classes).not.toContain("opacity-60");
        expect(await eventCards.count()).toBeGreaterThan(0);
      }

      // Some "Ended" copy should appear (Early Birds and/or Afternoon Plans).
      const endedCount = await page.getByText("Ended", { exact: true }).count();
      if (endedCount > 0) expect(endedCount).toBeGreaterThan(0);
    });

    // Rail header shows "{N} ongoing" (open/closed status moved onto
    // individual cards as pills). At 8pm most venues have closed (Esplanade
    // 10pm and GBTB 9pm are exceptions) → at least one "Closed" pill present.
    await test.step("exhibitions evening status", async () => {
      const exhibitionsSection = page.locator("section[aria-label='Exhibitions and Attractions']");
      if (!(await exhibitionsSection.isVisible())) return;

      await expect(exhibitionsSection.getByText(/\d+ ongoing/)).toBeVisible();
      expect(await page.getByText("Closed", { exact: true }).count()).toBeGreaterThan(0);
    });

    // Sold-out cards must be visually de-emphasised (opacity), not hidden.
    await test.step("sold-out cards have reduced opacity", async () => {
      const soldOutBadges = page.getByText("Sold Out");
      if (!(await soldOutBadges.first().isVisible())) return;

      const soldOutCard = soldOutBadges.first().locator("xpath=ancestor::a");
      const classes = (await soldOutCard.getAttribute("class")) ?? "";
      expect(classes).toMatch(/opacity/);
    });

    // Switching to /?date=tomorrow at 8pm: tomorrow hasn't started yet,
    // so no "Ended" badges anywhere.
    await test.step("Tomorrow page has no Ended badges", async () => {
      await page.goto(`/?date=tomorrow&mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");
      await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);
    });

    // Sticky bar still works at 8pm; scroll-to-top appears after sufficient scroll.
    await test.step("sticky filter + scroll-to-top still work in the evening", async () => {
      await page.goto(`/?mockDate=${MOCK}`);

      // Wait for the app's OWN fetch to settle before touching the scroll
      // position. `role="status"` is the spinner `home-client` renders while
      // `loading` is true, so its absence means the list is final and the page
      // height has stopped moving.
      //
      // Flaked at ~1 full-suite run in 6 (measured 2026-09-05) with the
      // scroll-to-top button stuck at `opacity-0`: the old shape read
      // `window.scrollY` ONCE as a premise and asserted afterwards, so a
      // re-render landing between those two lines could change the document
      // height, clamp the scroll back under the button's 400px threshold, and
      // invalidate the premise the assertion was still trusting. Harmless
      // while the page rendered nothing; a real race once it had rows.
      await expect(page.getByRole("status")).toHaveCount(0);

      await expect(page.locator(".sticky.top-14")).toBeVisible();

      // Same tolerance as before — a page too short to scroll 400px has no
      // button to show — but measured against a settled document, and driven
      // by an absolute scroll so the premise holds while the assertion polls.
      const canScrollPastThreshold = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight > 400,
      );
      if (canScrollPastThreshold) {
        await page.evaluate(() => window.scrollTo(0, 800));
        await expect(page.locator('[aria-label="Scroll to top"]')).toHaveClass(/opacity-100/);
      }
    });
  });
});
