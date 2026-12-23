import { test, expect } from "@playwright/test";
import { refetched } from "./gate";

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
    await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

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
      await expect(h1).toContainText(/\d+ events?/);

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

    // The mobile <select>s are display:none at this width, so role queries
    // reach only the desktop pills and tabs.
    const bar = page.getByRole("group", { name: "Event categories" });

    // Weekday set: Today / Tomorrow / Weekend / Week / Past — NO "Next Week"
    // (that one only swaps in on Sat/Sun, covered by test3 weekend group).
    // Only the active pill carries the "· {count}" suffix ("Today · 39").
    await test.step("date pills (weekday set, Today active)", async () => {
      await expect(page.getByRole("button", { name: /^Today · [\d,]+$/ })).toBeVisible();
      for (const name of ["Tomorrow", "This Weekend", "This Week", "Past Events"]) {
        await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
      }
      await expect(page.getByRole("button", { name: /^Next Week/ })).toHaveCount(0);
    });

    // CategoryTabs collapses overflow into a "More ▾" menu — visible count
    // varies with viewport. Sample category names from both visible row and
    // overflow menu before asserting.
    await test.step("category tabs (All active, includes overflow)", async () => {
      // #412: the pills are plain toggle buttons in a labelled group, so
      // More has to be filtered out of the row by name.
      const moreBtn = bar.getByRole("button", { name: /^More/ });
      const pills = bar.getByRole("button").filter({ hasNotText: /^More/ });
      const visibleTabTexts = await pills.allTextContents();
      let allTabTexts = visibleTabTexts;
      if (await moreBtn.isVisible()) {
        await moreBtn.click();
        const overflowItems = await bar.getByRole("button").allTextContents();
        allTabTexts = [...visibleTabTexts, ...overflowItems];
        await page.keyboard.press("Escape"); // close the menu
      }
      const joined = allTabTexts.join("|");
      for (const cat of ["All", "Music & Nightlife", "Arts & Culture", "Others"]) {
        expect(joined).toContain(cat);
      }

      // "All" is always in the first slot → never overflows.
      await expect(pills.filter({ hasText: /All/ }).first()).toHaveAttribute(
        "aria-pressed",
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
      const exhibitionsSection = page.getByRole("region", { name: "Exhibitions and Attractions" });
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

    // A Friday morning has well over 10 events in a section, so the section
    // collapses. Tests collapse/expand via the top header button AND the
    // mirrored bottom-of-section pill.
    await test.step("event cards + section collapse/expand (top + bottom)", async () => {
      const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
      await expect(eventCards.first().locator("h3, h4").first()).toBeVisible();

      const viewAllLink = page.getByText(/View all \d+/);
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

    // After scrolling, the filter strip clamps to nav-bottom (56px), so its
    // first pill sits just under the nav instead of scrolling away with the
    // hero. The page is several screens tall, so it must be able to scroll.
    await test.step("sticky filter clamps after scroll", async () => {
      await page.evaluate(() => window.scrollTo({ top: 500, behavior: "instant" }));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
      const pillBox = await page.getByRole("button", { name: /^Today · / }).boundingBox();
      expect(pillBox).toBeTruthy();
      expect(pillBox!.y).toBeGreaterThanOrEqual(56);
      expect(pillBox!.y).toBeLessThan(100);
    });

    // Floating "back to top" button appears past 500px of scroll, returns the
    // user to top, then hides itself again. Driven by absolute scrolls, and read
    // through the rendered opacity rather than the class that sets it.
    await test.step("scroll-to-top button shows / acts / hides", async () => {
      const scrollBtn = page.getByRole("button", { name: "Scroll to top" });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(scrollBtn).toHaveCSS("opacity", "0");

      await page.evaluate(() => window.scrollTo(0, 800));
      await expect(scrollBtn).toHaveCSS("opacity", "1");
      await scrollBtn.click();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50);
      await expect(scrollBtn).toHaveCSS("opacity", "0");
    });
  });
});
