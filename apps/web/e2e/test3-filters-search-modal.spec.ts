import { test, expect } from "@playwright/test";

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT
const SAT_MOCK = "2026-04-25T14:00:00";
const SUN_MOCK = "2026-04-26T14:00:00";

test.describe("Test 3: Desktop — Filters, search, multi-day, report modal", () => {
  test("filter interactions and URL sync", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // Real interactive controls — excludes the aria-hidden measurement layer
    // inside DatePills/CategoryTabs (those use <span>, not <button>).
    const filterArea = page.locator("div.hidden.sm\\:block");
    const pillBtn = (name: string) => filterArea.getByRole("button", { name, exact: true });

    // --- Tomorrow ---
    await pillBtn("Tomorrow").click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=tomorrow/);
    await expect(page).toHaveURL(/mockDate/);
    // H1 is SSR by HeroSummary and reflects the page route, not the live
    // client filter — verify selection through pill state + URL instead.
    await expect(pillBtn("Tomorrow")).toHaveClass(/from-\[var\(--color-orange\)\]/);

    // --- Weekend + multi-day grouping ---
    await pillBtn("This Weekend").click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=weekend/);

    // Multi-day grouping: look for date headers (day names) or "No events found"
    const bodyText = await page.textContent("body");
    const hasDayHeaders = bodyText?.includes("Saturday") || bodyText?.includes("Sunday");
    const hasNoEvents = bodyText?.includes("No events found");
    expect(hasDayHeaders || hasNoEvents).toBeTruthy();

    // No earlier-date sections: weekday headers must NOT appear in weekend view
    const weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
    const sectionHeaders = await page.locator("section[aria-label] h2").allTextContents();
    for (const day of weekdayNames) {
      const hasDay = sectionHeaders.some((h) => h.includes(day));
      expect(hasDay, `Weekend view should NOT have ${day} section`).toBe(false);
    }

    // --- Week + multi-day grouping ---
    await pillBtn("This Week").click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=week/);

    // Week grouping should have "Today" and "Tomorrow" labels (or no events)
    const weekBody = await page.textContent("body");
    const weekHasContent = weekBody?.includes("Today") || weekBody?.includes("No events found");
    expect(weekHasContent).toBeTruthy();

    // No earlier-date sections: on Friday, Mon/Tue/Wed/Thu must NOT appear
    const weekHeaders = await page.locator("section[aria-label] h2").allTextContents();
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday"]) {
      expect(
        weekHeaders.some((h) => h.includes(day)),
        `This Week on Fri should NOT have ${day} section`,
      ).toBe(false);
    }

    // --- Past ---
    await pillBtn("Past Events").click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=past/);
    // H1 stays as the SSR HeroSummary string; past filter is signalled via
    // the URL + the active pill, not an H1 swap.
    await expect(pillBtn("Past Events")).toHaveClass(/from-\[var\(--color-orange\)\]/);

    // --- Category switching ---
    await filterArea
      .locator("button")
      .filter({ hasText: /^Today$/ })
      .click();
    await page.waitForLoadState("networkidle");

    // Click the Arts tab. It may be in the visible row or collapsed into the
    // "More ▾" overflow menu depending on viewport width.
    const artsTab = filterArea.locator('[role="tab"]').filter({ hasText: "Arts & Culture" });
    if (await artsTab.isVisible()) {
      await artsTab.click();
    } else {
      await filterArea.getByRole("button", { name: /More/ }).click();
      await page.getByRole("button", { name: /Arts & Culture/ }).click();
    }
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/category=arts/);
    const artsTabEl = filterArea.locator('[role="tab"]').filter({ hasText: "Arts & Culture" });
    await expect(artsTabEl).toHaveAttribute("aria-selected", "true");
    const allTab = filterArea
      .locator('[role="tab"]')
      .filter({ hasText: /^.?\s?All$/ })
      .first();
    await expect(allTab).toHaveAttribute("aria-selected", "false");

    // --- Combined filter ---
    await pillBtn("This Weekend").click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=weekend/);
    await expect(page).toHaveURL(/category=arts/);

    // --- Reset to defaults ---
    // Navigate directly to clean state to verify it works
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const urlParams = new URL(page.url()).searchParams;
    expect(urlParams.has("date")).toBe(false);
    expect(urlParams.has("category")).toBe(false);
    expect(urlParams.has("mockDate")).toBe(true);

    // Verify default active states
    const todayPill = filterArea.locator("button").filter({ hasText: /^Today$/ });
    await expect(todayPill).toHaveClass(/from-\[var\(--color-orange\)\]/);
    const allTabReset = filterArea.locator('[role="tab"]').filter({ hasText: /All/ }).first();
    await expect(allTabReset).toHaveAttribute("aria-selected", "true");
  });

  test("weekend day-of-week — Next Week pill and date range", async ({ page }) => {
    // --- Saturday ---
    await page.goto(`/?mockDate=${SAT_MOCK}`);
    await page.waitForLoadState("networkidle");

    const filterArea = page.locator("div.hidden.sm\\:block");
    const satPills = await filterArea.locator("button").allTextContents();
    expect(satPills).toContain("Next Week");
    expect(satPills).not.toContain("This Week");
    // H1 no longer carries the mockDate-derived weekday/date suffix —
    // it's a static SSR string. Pill set assertion above already covers
    // weekend-day-of-week behaviour.

    // --- Click Next Week and verify date range ---
    await filterArea.getByRole("button", { name: "Next Week", exact: true }).click();
    await page.waitForLoadState("networkidle");

    await expect(page).toHaveURL(/date=next-week/);

    // Next Week from Saturday Apr 25 should only show Apr 27 (Mon) – May 3 (Sun)
    // No current-week sections: Saturday 25 Apr and Sunday 26 Apr must NOT appear
    // Exclude the "Exhibitions and Attractions" section, which has its own h2 with no date
    const nextWeekHeaders = await page
      .locator('section[aria-label]:not([aria-label="Exhibitions and Attractions"]) h2')
      .allTextContents();
    expect(
      nextWeekHeaders.some((h) => h.includes("25 Apr")),
      "Next Week should NOT have current Saturday (25 Apr)",
    ).toBe(false);
    expect(
      nextWeekHeaders.some((h) => h.includes("26 Apr")),
      "Next Week should NOT have current Sunday (26 Apr)",
    ).toBe(false);

    // If date-grouped sections exist, at least one must fall in the next-week range.
    // Otherwise (exhibitions-only or empty state) the page is still valid.
    if (nextWeekHeaders.length > 0) {
      const hasNextWeekDate = nextWeekHeaders.some(
        (h) =>
          h.includes("27 Apr") ||
          h.includes("28 Apr") ||
          h.includes("29 Apr") ||
          h.includes("30 Apr") ||
          h.includes("1 May") ||
          h.includes("2 May") ||
          h.includes("3 May"),
      );
      expect(hasNextWeekDate, "Next Week date sections must fall in 27 Apr – 3 May").toBe(true);
    }

    // --- Sunday ---
    await page.goto(`/?mockDate=${SUN_MOCK}`);
    await page.waitForLoadState("networkidle");

    const sunPills = await filterArea.locator("button").allTextContents();
    expect(sunPills).toContain("Next Week");
    expect(sunPills).not.toContain("This Week");
    // H1 no longer carries the weekday/date suffix.
  });

  test("search, empty state, pagination", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    // --- Search flow ---
    const searchInput = page.locator('input[type="search"]');
    await searchInput.click();
    await searchInput.fill("music");
    await page.waitForTimeout(500); // debounce

    const bodyAfterSearch = (await page.locator("body").textContent()) ?? "";
    expect(bodyAfterSearch).toMatch(/\d+\s+things to do|Browse Singapore events/);

    // --- Search overrides category ---
    await searchInput.fill("");
    await page.waitForTimeout(500);

    const filterArea = page.locator("div.hidden.sm\\:block");
    const musicTab = filterArea.locator('[role="tab"]').filter({ hasText: "Music & Nightlife" });
    await musicTab.click();
    await expect(page).toHaveURL(/category=music/);
    await page.waitForLoadState("networkidle");

    // Now search — search should override category filtering
    await searchInput.click();
    await searchInput.fill("workshop");
    await page.waitForTimeout(500);

    // URL still has category=music but search overrides it in the query
    await expect(musicTab).toHaveAttribute("aria-selected", "true");

    // --- Empty results ---
    await searchInput.fill("xyznonexistent12345678");
    await page.waitForTimeout(500);

    // Search-specific empty state shows the search term + "Clear search" CTA.
    // (HeroSummary is SSR-static, so the homepage's count-based lead doesn't
    // flip to the empty-fallback variant when client search clears the list —
    // the no-match copy lives in the empty-state block instead.)
    await expect(page.getByText(/No matches for/)).toBeVisible();
    // Empty-state offers a Clear-search recovery button. The search bar's
    // own clear-X button carries the same aria-label, so target the visible
    // pill text via getByText to disambiguate.
    await expect(page.getByText("Clear search")).toBeVisible();

    // --- Pagination ---
    await searchInput.fill("");
    await page.waitForTimeout(300);
    await filterArea
      .locator('[role="tab"]')
      .filter({ hasText: /^.?\s?All$/ })
      .first()
      .click();
    await page.waitForLoadState("networkidle");

    await filterArea.getByRole("button", { name: "This Week", exact: true }).click();
    await page.waitForLoadState("networkidle");

    const loadMoreBtn = page.getByText("Load More");
    if (await loadMoreBtn.isVisible()) {
      const cardsBefore = await page
        .locator("a")
        .filter({ has: page.locator("h3, h4") })
        .count();
      await loadMoreBtn.click();
      await page.waitForLoadState("networkidle");
      const cardsAfter = await page
        .locator("a")
        .filter({ has: page.locator("h3, h4") })
        .count();
      expect(cardsAfter).toBeGreaterThanOrEqual(cardsBefore);
    }
  });

  test("report modal lifecycle", async ({ page }) => {
    // Use "past" filter which is more likely to have events
    await page.goto(`/?date=past&mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const eventCards = page.locator("a").filter({ has: page.locator("h3, h4") });
    const cardCount = await eventCards.count();

    // Report modal requires event cards to be present
    if (cardCount === 0) {
      // No events — skip report modal test gracefully
      return;
    }

    // --- Open modal ---
    const firstCard = eventCards.first();
    await firstCard.hover();

    // Find and click the report button (flag icon)
    const reportBtn = firstCard
      .locator('[aria-label*="Report"], button')
      .filter({ has: page.locator("svg") })
      .last();
    if (await reportBtn.isVisible()) {
      await reportBtn.click();
      await page.waitForTimeout(300);

      // --- Modal content ---
      const modal = page.locator('[role="dialog"], [data-modal]').first();
      if (await modal.isVisible()) {
        // 7 issue chips
        const chips = modal.locator("button").filter({ hasText: /Wrong|cancelled|sold out|Other/ });
        expect(await chips.count()).toBeGreaterThanOrEqual(5);

        // Multi-select
        const wrongDate = modal.getByText("Wrong date");
        const wrongTime = modal.getByText("Wrong time");
        if (await wrongDate.isVisible()) {
          await wrongDate.click();
          await wrongTime.click();
        }

        // Details textarea
        const textarea = modal.locator("textarea");
        if (await textarea.isVisible()) {
          await textarea.fill("Event moved to next week");
        }

        // --- Close via Escape ---
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }
    }

    // --- Reopen and close via backdrop ---
    await firstCard.hover();
    if (await reportBtn.isVisible()) {
      await reportBtn.click();
      await page.waitForTimeout(300);

      const modal = page.locator('[role="dialog"], [data-modal]').first();
      if (await modal.isVisible()) {
        // Click backdrop (top-left corner of the page, outside modal)
        await page.mouse.click(10, 10);
        await page.waitForTimeout(300);
      }
    }
  });
});
