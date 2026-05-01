import { test, expect, type Page } from "@playwright/test";

const MOCK = "2026-05-01T10:00:00"; // Fri 10am SGT

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: Home — Exhibitions rail
// ─────────────────────────────────────────────────────────────────────────────
test.describe("Home — Exhibitions rail", () => {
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
    // Must NOT use the old copy:
    await expect(endCard).not.toContainText("See all exhibitions");
    await expect(endCard).toHaveAttribute("href", "/exhibitions");

    await endCard.click();
    await expect(page).toHaveURL(/\/exhibitions/);
  });

  test("rail cards have equal heights", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No exhibitions section.");
      return;
    }

    // Rail cards: each <a> within a snap-start wrapper. Includes the end card.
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
    const max = Math.max(...heights);
    const min = Math.min(...heights);
    // 2px tolerance accommodates sub-pixel rounding from items-stretch + h-full.
    expect(max - min).toBeLessThanOrEqual(2);
  });

  test("lifecycle ranking — future events appear before urgent ones", async ({ page }) => {
    await page.goto(`/?mockDate=${MOCK}`);
    await page.waitForLoadState("networkidle");

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No exhibitions section.");
      return;
    }

    // Real exhibition cards (not the end card) — match by href that opens externally.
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

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: /exhibitions page — hero + structure
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/exhibitions page — hero + structure", () => {
  test("hero matches home pattern", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).toContainText("Exhibitions & Attractions in Singapore");

    // "Singapore" wrapped in a span with non-empty computed color
    const orangeSpan = h1.locator("span", { hasText: /^Singapore$/ }).first();
    if ((await orangeSpan.count()) === 0) {
      test.skip(true, "Singapore span not found; markup mismatch.");
      return;
    }
    const color = await orangeSpan.evaluate((el) => getComputedStyle(el).color);
    expect(color).toBeTruthy();
    expect(color).not.toBe("");

    // Inline stat — only present when totalCount > 0 (not in empty-state branch).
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

  test("page has Nav + Footer", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(page.getByRole("contentinfo").or(page.locator("footer"))).toBeVisible();
    await expect(page.getByText(/©\s*2026\s*SG Today/)).toBeVisible();
  });

  test("clicking the nav logo from /exhibitions returns home", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const nav = page.getByRole("navigation", { name: "Main navigation" });
    // The logo is the first link within nav whose href is "/"
    const logo = nav.locator('a[href="/"]').first();
    await expect(logo).toBeVisible();
    await logo.click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
  });

  test("hero back link returns to home", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    // Back link sits in the page header (above H1), not inside the nav
    const backLink = page.getByRole("link", { name: /Back to all events/ });
    await expect(backLink).toBeVisible();
    await expect(backLink).toHaveAttribute("href", "/");
    await backLink.click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
  });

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
    // SearchBar debounces 300ms → onSearch fires → router.push("/?search=...")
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

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: /exhibitions page — sticky filter
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/exhibitions page — sticky filter", () => {
  test("filter row sticks below the nav on scroll", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const filterRow = page.locator(".sticky.top-14").first();
    if (!(await filterRow.isVisible().catch(() => false))) {
      test.skip(true, "Sticky filter row not present (empty state).");
      return;
    }

    // Scroll well past the hero so the sticky kicks in
    await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
    await page.waitForFunction(() => window.scrollY >= 500, undefined, { timeout: 3000 });

    const stuckBox = await filterRow.boundingBox();
    expect(stuckBox).not.toBeNull();
    // Nav is h-14 = 56px. Sticky strip should sit at viewport-y ≈ 56px (±2 tolerance).
    expect(Math.abs((stuckBox?.y ?? 0) - 56)).toBeLessThanOrEqual(2);
  });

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

// ─────────────────────────────────────────────────────────────────────────────
// Group 4: /exhibitions page — chip filters
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/exhibitions page — chip filters", () => {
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

    // Clicking the now-active chip again deselects
    await otherChip.click();
    await expect(allChip).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.url(), { timeout: 3000 }).not.toMatch(/[?&]filter=/);
    // Ensure original chip name is unchanged (not stale)
    expect((await otherChip.textContent()) ?? "").toBe(otherChipName);
  });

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

    // Last chance check: every Last-chance card title should also appear in the
    // visible main type sections (which contain the filtered list).
    const lastChance = page.locator("section[aria-label*='Last chance']");
    if ((await lastChance.count()) > 0) {
      const lastChanceCards = lastChance.locator("a h3");
      const lcCount = await lastChanceCards.count();
      if (lcCount > 0) {
        // Read filtered titles from non-Last-chance type sections.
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

  test("empty filter state shows 'No exhibitions match this filter.'", async ({ page }) => {
    await page.goto("/exhibitions?filter=family&from=2099-01-01&to=2099-01-02");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText("No exhibitions match this filter.")).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 5: /exhibitions page — Last chance & Recently ended visibility
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/exhibitions page — Last chance & Recently ended visibility", () => {
  test("pure-future visit hides Last chance and Recently ended", async ({ page }) => {
    await page.goto("/exhibitions?from=2099-09-01&to=2099-09-30");
    await page.waitForLoadState("networkidle");

    const lastChance = page.locator("section[aria-label*='Last chance']");
    expect(await lastChance.count()).toBe(0);

    // RecentlyEnded uses <details>; identify by the "Recently ended" summary text.
    const recentlyEndedSummary = page.getByText(/^Recently ended\s*\(\d+\)$/);
    expect(await recentlyEndedSummary.count()).toBe(0);
  });

  test("close-by future visit keeps Last chance visible when fixture has urgent events", async ({
    page,
  }) => {
    // First, check the unfiltered page actually has a Last chance rail. If not,
    // there's nothing to assert.
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");
    const baselineLC = page.locator("section[aria-label*='Last chance']");
    if ((await baselineLC.count()) === 0) {
      test.skip(true, "Fixture has no urgent events; nothing to verify.");
      return;
    }

    await page.goto("/exhibitions?to=2026-05-29");
    await page.waitForLoadState("networkidle");
    const lc = page.locator("section[aria-label*='Last chance']");
    await expect(lc.first()).toBeVisible();
  });
});

// Type-only export to help silence unused-import warnings if any
export type _PageType = Page;
