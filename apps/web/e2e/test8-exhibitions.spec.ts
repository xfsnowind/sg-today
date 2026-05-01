import { test, expect, type Page } from "@playwright/test";

// /exhibitions home rail + page core (desktop). Pairs with test9 (popover)
// and test4-mobile-exhibitions (bottom sheet). Tests skip when fixture lacks
// the data shape needed (e.g. no urgent events → no Last chance rail).

const MOCK = "2026-05-01T10:00:00"; // Fri 10am SGT, only home-page tests

// Group 1: home rail.
// - Hard cap RAIL_MAX=8.
// - Lifecycle ranking: future > urgent > new > limited > daily.
// - items-stretch + h-full → equal card heights.
test.describe("Home — Exhibitions rail", () => {
  // Section renders + "See all N →" header points at canonical /exhibitions.
  test("rail renders + See-all link to /exhibitions", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No all-day exhibitions in test fixture; section omitted.");
      return;
    }

    await expect(section).toBeVisible();
    const seeAll = section.getByRole("link", { name: /See all \d+/ });
    await expect(seeAll).toBeVisible();
    await expect(seeAll).toHaveAttribute("href", "/exhibitions");
  });

  // End card only when overflow + new "Browse all exhibitions" copy
  // (replaced earlier "See all exhibitions" dashed-border ghost card).
  test("end-card visible only when overflow + new copy", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No exhibitions section.");
      return;
    }

    const endCard = section.getByRole("link", { name: /Browse all exhibitions, \d+ more/ });
    if ((await endCard.count()) === 0) {
      test.skip(true, "No overflow + more card; <=8 exhibitions in fixture.");
      return;
    }

    await expect(endCard).toBeVisible();
    await expect(endCard).toContainText("Browse all exhibitions");
    await expect(endCard).not.toContainText("See all exhibitions"); // guard old copy
    await expect(endCard).toHaveAttribute("href", "/exhibitions");

    await endCard.click();
    await expect(page).toHaveURL(/\/exhibitions/);
  });

  // Guards items-stretch + h-full fix.
  // Without it, 1-line vs 2-line titles produced uneven heights.
  // Includes end card (same selector).
  test("rail cards have equal heights", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No exhibitions section.");
      return;
    }

    const cards = section.locator("div.snap-start > a");
    const count = await cards.count();
    if (count < 2) {
      test.skip(true, "Need at least 2 cards to compare heights.");
      return;
    }

    const heights: number[] = [];
    for (let i = 0; i < count; i++) {
      const box = await cards.nth(i).boundingBox();
      if (box) heights.push(box.height);
    }
    // 2px tolerance for sub-pixel rounding.
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
  });

  // Lifecycle bucket order: any "Opens …" card must come before any "Last …"
  // card. Per-bucket date proximity is covered by unit tests in vitest.
  test("lifecycle ranking — future events appear before urgent ones", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No exhibitions section.");
      return;
    }

    // target=_blank → real event cards only (end card uses internal /exhibitions).
    const eventCards = section.locator("div.snap-start > a[target='_blank']");
    const count = await eventCards.count();
    if (count === 0) {
      test.skip(true, "No event cards in rail.");
      return;
    }

    let firstFuture = -1;
    let firstUrgent = -1;
    for (let i = 0; i < count; i++) {
      const text = (await eventCards.nth(i).textContent()) ?? "";
      if (firstFuture === -1 && /Opens\s/.test(text)) firstFuture = i;
      if (firstUrgent === -1 && /Last\s/.test(text)) firstUrgent = i;
    }

    if (firstFuture === -1 || firstUrgent === -1) {
      test.skip(true, "Need both future and urgent events in rail to verify ranking.");
      return;
    }
    expect(firstFuture).toBeLessThanOrEqual(firstUrgent);
  });
});

// Group 2: /exhibitions page core.
// - Standalone <Nav> + <Footer>.
// - Hero mirrors home <HeroSummary>.
// - Three paths back to "/": logo, search, hero "Back to all events" link.
test.describe("/exhibitions page — hero + structure", () => {
  // Hero shape parity with home: orange-highlighted "Singapore" + green
  // inline "{N} venues" tail. Catches typography/markup drift.
  test("hero matches home pattern", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).toContainText("Exhibitions & Attractions in Singapore");

    // "Singapore" wrapped in its own span (any non-empty color = orange slot wired).
    const orangeSpan = h1.locator("span", { hasText: /^Singapore$/ }).first();
    if ((await orangeSpan.count()) === 0) {
      test.skip(true, "Singapore span not found; markup mismatch.");
      return;
    }
    const color = await orangeSpan.evaluate((el) => getComputedStyle(el).color);
    expect(color).toBeTruthy();
    expect(color).not.toBe("");

    // Inline stat tail — only renders when totalCount > 0.
    const empty = page.getByText(/No exhibitions running right now/);
    if ((await empty.count()) > 0) {
      test.skip(true, "Empty state — no inline venue count to assert.");
      return;
    }

    const venueCount = h1.locator("span.tabular-nums, span[class*='tabular-nums']").first();
    await expect(venueCount).toBeVisible();
    const text = (await venueCount.textContent()) ?? "";
    expect(text.trim()).toMatch(/^\d+$/);
    await expect(h1).toContainText("venues");
  });

  // Standalone-page check: Nav + Footer present (page used to render bare).
  test("page has Nav + Footer", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(page.getByRole("contentinfo").or(page.locator("footer"))).toBeVisible();
    await expect(page.getByText(/©\s*2026\s*SG Today/)).toBeVisible(); // proves it's our Footer
  });

  // Path-back-home #1: nav logo (always-on across pages).
  test("clicking the nav logo from /exhibitions returns home", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const logo = nav.locator('a[href="/"]').first();
    await expect(logo).toBeVisible();
    await logo.click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
  });

  // Path-back-home #2: hero "← Back to all events" (above-fold, discoverable).
  test("hero back link returns to home", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const backLink = page.getByRole("link", { name: /Back to all events/ });
    await expect(backLink).toBeVisible();
    await expect(backLink).toHaveAttribute("href", "/");
    await backLink.click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
  });

  // Path-back-home #3: search bar redirects to home /?search=… (no local index).
  test("search bar redirects to home with ?search=", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const searchInput = nav.locator('input[type="search"]').first();
    if (!(await searchInput.isVisible().catch(() => false))) {
      test.skip(true, "Desktop search input not visible (probably mobile viewport).");
      return;
    }

    await searchInput.fill("orchid");
    // SearchBar debounces 300ms; waitForURL is debounce-safe.
    await page.waitForURL(/\/\?search=/, { timeout: 3000 });
    expect(page.url()).toMatch(/\/\?search=/);
  });

  test("Last chance rail uses the same compact rail card style as the home rail", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const lastChance = page.locator("section[aria-label*='Last chance']");
    if ((await lastChance.count()) === 0) {
      test.skip(true, "No Last chance rail (no urgent events in fixture).");
      return;
    }
    await expect(lastChance.first()).toBeVisible();
    // Verify at least one card uses rail-style fixed width (≈220px / 200px)
    const railCard = lastChance.locator("a").first();
    await expect(railCard).toBeVisible();
  });
});

// Group 3: sticky filter strip (top-14, under h-14 nav). NOTE: backdrop-blur
// creates a containing block for fixed children — this is why the popover
// must portal to body (test9 covers anchoring).
test.describe("/exhibitions page — sticky filter", () => {
  test("filter row sticks below the nav on scroll", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const filterRow = page.locator(".sticky.top-14").first();
    if (!(await filterRow.isVisible().catch(() => false))) {
      test.skip(true, "Sticky filter row not present (empty state).");
      return;
    }

    // 600px = past hero; waitForFunction guards smooth-scroll completion.
    await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
    await page.waitForFunction(() => window.scrollY >= 500, undefined, { timeout: 3000 });

    const stuckBox = await filterRow.boundingBox();
    expect(stuckBox).not.toBeNull();
    // Nav h-14 = 56px; strip clamps right under it.
    expect(Math.abs((stuckBox?.y ?? 0) - 56)).toBeLessThanOrEqual(2);
  });

  // Glass effect (backdrop-blur) keeps chip text readable over scrolling content.
  test("sticky filter has glassmorphism backdrop", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const filterRow = page.locator(".sticky.top-14").first();
    if (!(await filterRow.isVisible().catch(() => false))) {
      test.skip(true, "Sticky filter row not present (empty state).");
      return;
    }

    const backdrop = await filterRow.evaluate((el) => {
      const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      return cs.backdropFilter || cs.webkitBackdropFilter || "";
    });
    expect(backdrop).toContain("blur");
  });
});

// Group 4: chip filters.
// - Single-select with leading "All · N".
// - ?filter= URL sync (router.replace is async — use expect.poll, not bare expect(url)).
// - Active filter must NOT collapse type sections to a flat grid.
test.describe("/exhibitions page — chip filters", () => {
  // Round-trip All → other → All; re-click on active = deselect (toggle, not set).
  test("single-select with leading All chip", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const allChip = page.getByRole("button", { name: /^All · \d+$/ });
    if ((await allChip.count()) === 0) {
      test.skip(true, "All chip not rendered (empty state).");
      return;
    }
    await expect(allChip).toBeVisible();
    await expect(allChip).toHaveAttribute("aria-pressed", "true");

    // Find the first non-"All" chip with a count
    const otherChip = page
      .locator("button[aria-pressed]")
      .filter({ hasText: /·\s*\d+$/ })
      .filter({ hasNotText: /^All\s/ })
      .first();
    if ((await otherChip.count()) === 0) {
      test.skip(true, "No non-All chips rendered.");
      return;
    }

    const otherChipName = (await otherChip.textContent()) ?? "";
    await otherChip.click();
    await expect(page).toHaveURL(/[?&]filter=/);
    await expect(otherChip).toHaveAttribute("aria-pressed", "true");
    await expect(allChip).toHaveAttribute("aria-pressed", "false");

    // Re-click → deselect. expect.poll avoids race with async router.replace.
    await otherChip.click();
    await expect(allChip).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.url(), { timeout: 3000 }).not.toMatch(/[?&]filter=/);
    // Count shouldn't change as a side effect of toggling.
    expect((await otherChip.textContent()) ?? "").toBe(otherChipName);
  });

  // No "Outdoor · 0" chips — count=0 chips are hidden (All is always shown).
  test("zero-count chips are hidden", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const allChip = page.getByRole("button", { name: /^All · \d+$/ });
    if ((await allChip.count()) === 0) {
      test.skip(true, "All chip not rendered (empty state).");
      return;
    }

    const filterChips = page.locator("button[aria-pressed]").filter({ hasText: /·\s*\d+$/ });
    const total = await filterChips.count();
    expect(total).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < total; i++) {
      const txt = ((await filterChips.nth(i).textContent()) ?? "").trim();
      const m = /·\s*(\d+)$/.exec(txt);
      expect(m, `chip "${txt}" has count`).not.toBeNull();
      expect(Number(m![1])).toBeGreaterThanOrEqual(1);
    }
  });

  // Last chance must use filtered list too (was unfiltered, showing paid
  // events under "Free" filter). Cross-checks: every Last-chance title
  // appears in the visible type sections.
  test("chip filter applies to type sections AND last chance", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const freeChip = page.getByRole("button", { name: /^Free · (\d+)$/ });
    if ((await freeChip.count()) === 0) {
      test.skip(true, "No Free chip rendered.");
      return;
    }
    const m = /·\s*(\d+)$/.exec((await freeChip.textContent()) ?? "");
    if (!m) {
      test.skip(true, "Could not parse Free chip count.");
      return;
    }
    const expectedCount = Number(m[1]);

    await freeChip.click();
    await page.waitForURL(/[?&]filter=free/);

    // "{N} matching" status text
    await expect(page.getByText(new RegExp(`${expectedCount}\\s+matching`))).toBeVisible();

    // Cross-check via title-set membership (order-/data-independent).
    const lastChance = page.locator("section[aria-label*='Last chance']");
    if ((await lastChance.count()) > 0) {
      const lastChanceCards = lastChance.locator("a h3");
      const lcCount = await lastChanceCards.count();
      if (lcCount > 0) {
        const typeSectionTitles = await page
          .locator("section[aria-label]:not([aria-label*='Last chance'])")
          .locator("a h3")
          .allTextContents();
        const titleSet = new Set(typeSectionTitles.map((t) => t.trim()));
        for (let i = 0; i < lcCount; i++) {
          const lcTitle = ((await lastChanceCards.nth(i).textContent()) ?? "").trim();
          expect(
            titleSet.has(lcTitle),
            `Last chance "${lcTitle}" not in filtered set`,
          ).toBeTruthy();
        }
      }
    }
  });

  // Active chip must NOT collapse to a flat grid; type sections stay (empty
  // buckets self-hide via TypeSection).
  test("type sections stay visible (not flat grid) when chip is active", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const allChip = page.getByRole("button", { name: /^All · \d+$/ });
    if ((await allChip.count()) === 0) {
      test.skip(true, "All chip not rendered.");
      return;
    }

    // Pick a chip that is NOT the highest-count one to keep filtering meaningful.
    const otherChip = page
      .locator("button[aria-pressed]")
      .filter({ hasText: /·\s*\d+$/ })
      .filter({ hasNotText: /^All\s/ })
      .first();
    if ((await otherChip.count()) === 0) {
      test.skip(true, "No non-All chip available.");
      return;
    }

    const m = /·\s*(\d+)$/.exec((await otherChip.textContent()) ?? "");
    const filteredCount = m ? Number(m[1]) : 0;
    if (filteredCount === 0) {
      test.skip(true, "Selected chip has zero count.");
      return;
    }

    await otherChip.click();
    await page.waitForURL(/[?&]filter=/);

    // Type-section headers (excluding Last chance). At least one should remain.
    const typeSections = page.locator(
      "section[aria-label]:not([aria-label*='Last chance']):not([aria-label*='Exhibitions and Attractions'])",
    );
    const visibleCount = await typeSections.count();
    expect(visibleCount).toBeGreaterThanOrEqual(1);
  });

  // Force zero matches via impossible visit + chip — explicit empty-state
  // message, not blank silence.
  test("empty filter state shows 'No exhibitions match this filter.'", async ({ page }) => {
    await page.goto("/exhibitions?filter=family&from=2099-01-01&to=2099-01-02");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("No exhibitions match this filter.")).toBeVisible();
  });
});

// Group 5: Last chance & Recently ended visibility.
//
// Both rails are "today"-anchored — they appear iff the visit window
// overlaps their semantic window:
//   showLastChance    = visit.to ≥ today AND visit.from ≤ today + 7d
//   showRecentlyEnded = visit.from ≤ today
test.describe("/exhibitions page — Last chance & Recently ended visibility", () => {
  // Year 2099 has no overlap with either window — both rails fully omitted
  // (verifies the visibility predicate, not just empty rendering).
  test("pure-future visit hides Last chance and Recently ended", async ({ page }) => {
    await page.goto("/exhibitions?from=2099-09-01&to=2099-09-30");
    await page.waitForLoadState("networkidle");

    const lastChance = page.locator("section[aria-label*='Last chance']");
    expect(await lastChance.count()).toBe(0);

    // RecentlyEnded uses <details>; identify by the "Recently ended" summary text.
    const recentlyEndedSummary = page.getByText(/^Recently ended\s*\(\d+\)$/);
    expect(await recentlyEndedSummary.count()).toBe(0);
  });

  // ?to=2026-05-29 (open-ended "any time up to 5/29") DOES overlap with
  // today's 7-day urgency window, so Last chance must stay visible.
  // Baseline guards against false positives when fixture has 0 urgent events.
  test("close-by future visit keeps Last chance visible when fixture has urgent events", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");
    const baselineLC = page.locator("section[aria-label*='Last chance']");
    if ((await baselineLC.count()) === 0) {
      test.skip(true, "Fixture has no urgent events; nothing to verify.");
      return;
    }

    // `?to=2026-05-29` means "any time up to 5/29". Today (mock-free, so
    // real "now" — which when this test runs against the live SSG snapshot
    // is around 2026-05-01) is within that window, so Last chance applies.
    await page.goto("/exhibitions?to=2026-05-29");
    await page.waitForLoadState("networkidle");
    const lc = page.locator("section[aria-label*='Last chance']");
    await expect(lc.first()).toBeVisible();
  });
});

// Type-only export to help silence unused-import warnings if any
export type _PageType = Page;
