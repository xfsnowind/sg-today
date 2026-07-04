import { test, expect } from "@playwright/test";

/**
 * Weekday morning full-page audit (desktop, Fri 8am SGT).
 *
 * Single test that walks the home-page surface top-to-bottom: nav → hero →
 * filter strip → exhibitions → event cards → sticky header → scroll-to-top.
 * `test.step` blocks isolate each surface so failures point at one section.
 *
 * Sister: test2-evening-audit.spec.ts (same surface, Fri 8pm),
 *         test4-mobile.spec.ts (mobile viewport).
 */

const MOCK = "2026-04-24T08:00:00"; // Fri 8am SGT

test.describe("Test 1: Desktop — Weekday morning full page audit", () => {
  test("full morning audit", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // Top-level chrome: logo, search, feedback link.
    await test.step("nav bar present", async () => {
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await expect(nav).toBeVisible();
      await expect(nav.locator('a[href="/"]')).toBeVisible();
      await expect(nav.locator('input[type="search"]')).toBeVisible();
      await expect(nav.locator('a[href="/feedback"]')).toBeVisible();
    });

    // H1 is now SSR'd by HeroSummary and stays static across filter clicks.
    // The inline stat span must share the H1's last-line baseline.
    await test.step("hero H1 + inline stat tail", async () => {
      const h1 = page.locator("h1");
      await expect(h1).toContainText("Things to do in Singapore");
      await expect(h1).toContainText("today");

      const heroBody = (await page.locator("body").textContent()) ?? "";
      expect(heroBody).toMatch(/\d+\s+events|No events today/);

      // Stat is a descendant of the H1 → shares the heading's last-line
      // baseline regardless of viewport width.
      const heroStatNumber = h1.locator("span").filter({ hasText: /^\d+$/ }).first();
      await expect(heroStatNumber).toBeVisible();
      const h1Box = await h1.boundingBox();
      const statBox = await heroStatNumber.boundingBox();
      expect(h1Box && statBox).toBeTruthy();
      expect(Math.abs(statBox!.y + statBox!.height - h1Box!.y - h1Box!.height)).toBeLessThanOrEqual(
        8,
      );
      // Single-line H1 on desktop → stat decisively to the right.
      expect(statBox!.x).toBeGreaterThan(h1Box!.x + h1Box!.width / 2);
    });

    const filterSection = page.locator(".sticky");

    // Weekday set: Today / Tomorrow / Weekend / Week / Past — NO "Next Week"
    // (that one only swaps in on Sat/Sun, covered by test3 weekend group).
    await test.step("date pills (weekday set, Today active)", async () => {
      const desktopPills = filterSection.locator("div.hidden.sm\\:block button");
      const pillTexts = await desktopPills.allTextContents();
      // Active pill carries a "· {count}" suffix (e.g. "Today · 39") since
      // the count was integrated into the active control instead of an
      // orphan label line. Match by startsWith for that one, exact for
      // the rest.
      expect(pillTexts.some((t) => t.startsWith("Today"))).toBe(true);
      for (const p of ["Tomorrow", "This Weekend", "This Week", "Past Events"]) {
        expect(pillTexts).toContain(p);
      }
      expect(pillTexts).not.toContain("Next Week");

      const todayPill = desktopPills.filter({ hasText: /^Today(?:\s+·\s+\d|$)/ });
      await expect(todayPill).toHaveClass(/from-\[var\(--color-orange\)\]/);
    });

    // CategoryTabs collapses overflow into a "More ▾" menu — visible count
    // varies with viewport. Sample category names from both visible row and
    // overflow menu before asserting.
    await test.step("category tabs (All active, includes overflow)", async () => {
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
        await page.keyboard.press("Escape"); // close the menu
      }
      const joined = allTabTexts.join("|");
      for (const cat of ["All", "Music & Nightlife", "Arts & Culture", "Others"]) {
        expect(joined).toContain(cat);
      }

      // "All" is always in the first slot → never overflows.
      await expect(tabs.filter({ hasText: /All/ }).first()).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    // 8am: nothing has ended yet, no "Ended" badge anywhere.
    await test.step("no Ended badges in the morning", async () => {
      await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);
    });

    // Rail header shows "{N} ongoing" (post-redesign copy — used to be
    // "X of Y open now / all closed for today" before the lifecycle ranking
    // refactor). Status pills moved onto individual cards.
    await test.step("exhibitions section header", async () => {
      const exhibitionsSection = page.locator("section[aria-label='Exhibitions and Attractions']");
      if (!(await exhibitionsSection.isVisible())) return;
      await expect(exhibitionsSection.getByText(/\d+ ongoing/)).toBeVisible();
    });

    // Nav and hero/sticky bar used to use different containers
    // (max-w-[1280px] vs max-w-[1200px]), so the logo sat ~56px inboard.
    // Now they share the same container; left edges align within 2px.
    await test.step("nav logo left-aligns with hero H1", async () => {
      const logoBox = await page.locator("nav a[href='/']").first().boundingBox();
      const heroH1Box = await page.locator("h1").first().boundingBox();
      expect(logoBox && heroH1Box).toBeTruthy();
      expect(Math.abs(logoBox!.x - heroH1Box!.x)).toBeLessThanOrEqual(2);
    });

    // Conditional: only run if fixture has cards. Tests collapse/expand
    // via the top header button AND the mirrored bottom-of-section pill.
    await test.step("event cards + section collapse/expand (top + bottom)", async () => {
      const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
      if ((await eventCards.count()) === 0) return;

      await expect(eventCards.first().locator("h3, h4").first()).toBeVisible();

      // Use count() (sync snapshot of the locator) to gate the block, then
      // expect().toBeVisible() to auto-wait for hydration. The previous
      // isVisible() shortcut would silently skip on a slow page.
      const viewAllLink = page.getByText(/View all \d+/);
      if ((await viewAllLink.count()) === 0) return;
      await expect(viewAllLink.first()).toBeVisible();

      // Bottom pill mirrors the top button when the section is collapsed.
      const bottomMore = page.getByRole("button", { name: /Show \d+ more events?/ });
      await expect(bottomMore.first()).toBeVisible();

      // Expand via the top button. After expansion the bottom button
      // changes to a "Collapse <section>" aria-labelled button (visible
      // text still "Show less") so AT can disambiguate the two.
      await viewAllLink.first().click();
      const topShowLess = page.getByRole("button", { name: "Show less", exact: true });
      const bottomCollapse = page.getByRole("button", { name: /^Collapse / });
      await expect(topShowLess.first()).toBeVisible();
      await expect(bottomCollapse.first()).toBeVisible();

      // Collapse via the bottom button — proves the new path works
      // end-to-end (and triggers the scroll-to-section-end behaviour).
      await bottomCollapse.first().click();
      await expect(viewAllLink.first()).toBeVisible();
    });

    // DatePills/CategoryTabs measurement ghosts used absolute+left:0 without
    // overflow clipping → their natural width leaked into document.scrollWidth
    // and produced an unwanted horizontal scrollbar.
    await test.step("no horizontal page scroll", async () => {
      const m = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(m.scrollW).toBeLessThanOrEqual(m.clientW);
    });

    // After scrolling, the filter strip clamps to nav-bottom (~56px).
    // Only assert when fixture has enough content to actually scroll.
    await test.step("sticky filter clamps after scroll", async () => {
      const stickyBar = page.locator(".sticky.top-14");
      await expect(stickyBar).toBeVisible();

      await page.evaluate(() => {
        window.scrollTo({ top: 500, behavior: "instant" });
        window.dispatchEvent(new Event("scroll"));
      });
      await page.waitForTimeout(300);
      if ((await page.evaluate(() => window.scrollY)) > 300) {
        const stickyBox = await stickyBar.boundingBox();
        expect(stickyBox).toBeTruthy();
        expect(stickyBox!.y).toBeLessThan(70);
      }
    });

    // Floating "back to top" button appears after sufficient scroll, returns
    // user to top, then hides itself again.
    await test.step("scroll-to-top button shows / acts / hides", async () => {
      const scrollBtn = page.locator('[aria-label="Scroll to top"]');
      // Mouse wheel ensures scroll events actually fire (vs. instant scrollTo).
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(500);

      if ((await page.evaluate(() => window.scrollY)) <= 400) return;

      await expect(scrollBtn).toHaveClass(/opacity-100/);
      await scrollBtn.click();
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => window.scrollY)).toBeLessThan(50);
      await expect(scrollBtn).toHaveClass(/opacity-0/);
    });
  });
});
