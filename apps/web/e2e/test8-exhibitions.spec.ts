import { test, expect } from "@playwright/test";
import { openPage, refetched } from "./gate";

// /exhibitions home rail + page core (desktop). Pairs with test9 (popover)
// and test4-mobile-exhibitions (bottom sheet). Tests skip when fixture lacks
// the data shape needed (e.g. no urgent events → no Last chance rail).

const MOCK = "2026-05-01T10:00:00"; // Fri 10am SGT, only home-page tests

// Group 1: home rail.
// - Hard cap RAIL_MAX=8.
// - Lifecycle ranking: future > urgent > new > limited > daily.
// - items-stretch + h-full → equal card heights.
test.describe("Home — Exhibitions rail", () => {
  // Single test — all sub-assertions share the same /?mockDate= setup.
  // Sub-sections use test.step + early-return when fixture lacks data.
  test("rail renders, links, equal heights, lifecycle ranking", async ({ page }) => {
    await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

    const section = page.getByRole("region", { name: "Exhibitions and Attractions" });
    if ((await section.count()) === 0) {
      test.skip(true, "No all-day exhibitions in test fixture; section omitted.");
      return;
    }
    await expect(section).toBeVisible();

    // "See all N →" header link points at canonical /exhibitions.
    await test.step("See-all link → /exhibitions", async () => {
      const seeAll = section.getByRole("link", { name: /See all \d+/ });
      await expect(seeAll).toBeVisible();
      await expect(seeAll).toHaveAttribute("href", "/exhibitions");
    });

    // End card only when overflow + new "Browse all exhibitions" copy
    // (replaced earlier "See all exhibitions" dashed-border ghost card).
    await test.step("end-card overflow + new copy", async () => {
      const endCard = section.getByRole("link", { name: /Browse all exhibitions, \d+ more/ });
      if ((await endCard.count()) === 0) return; // <=8 in fixture, no overflow
      await expect(endCard).toBeVisible();
      await expect(endCard).toContainText("Browse all exhibitions");
      await expect(endCard).not.toContainText("See all exhibitions"); // guard old copy
      await expect(endCard).toHaveAttribute("href", "/exhibitions");
    });

    // Guards items-stretch + h-full fix.
    // Without it, 1-line vs 2-line titles produced uneven heights.
    await test.step("equal card heights", async () => {
      const cards = section.locator("div.snap-start > a");
      const count = await cards.count();
      if (count < 2) return;
      const heights: number[] = [];
      for (let i = 0; i < count; i++) {
        const box = await cards.nth(i).boundingBox();
        if (box) heights.push(box.height);
      }
      // 2px tolerance for sub-pixel rounding.
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
    });

    // Lifecycle bucket order: any "Opens …" card must come before any "Last …".
    // Per-bucket date proximity is covered by unit tests in vitest.
    await test.step("lifecycle ranking — future before urgent", async () => {
      // target=_blank → real event cards only (end card is internal link).
      const eventCards = section.locator("div.snap-start > a[target='_blank']");
      const count = await eventCards.count();
      if (count === 0) return;

      let firstFuture = -1;
      let firstUrgent = -1;
      for (let i = 0; i < count; i++) {
        const text = (await eventCards.nth(i).textContent()) ?? "";
        if (firstFuture === -1 && /Opens\s/.test(text)) firstFuture = i;
        if (firstUrgent === -1 && /Last\s/.test(text)) firstUrgent = i;
      }
      if (firstFuture === -1 || firstUrgent === -1) return; // need both buckets
      expect(firstFuture).toBeLessThanOrEqual(firstUrgent);
    });

    // ExhibitionCard always uses cfImageLoader (`r=cf-image`), so this rail
    // follows /exhibitions onto Cloudflare Images.
    // Every other proxied image on home (timeline EventCards, ConcertRail)
    // must keep the site-wide loader: no `r`, so the proxy's Photon default
    // and its warmed raw-URL cache key apply.
    await test.step("rail on cf-image, rest of home on the default loader", async () => {
      const candidates = await page.locator("img[srcset]").evaluateAll((els) =>
        els.flatMap((el) => {
          const inRail = !!el.closest('section[aria-label="Exhibitions and Attractions"]');
          return (el.getAttribute("srcset") ?? "")
            .split(", ")
            .map((c) => ({ inRail, url: c.split(" ")[0] }))
            .filter((c) => /^https?:/.test(c.url));
        }),
      );
      const r = (u: string) => new URL(u).searchParams.get("r");
      const rail = candidates.filter((c) => c.inRail);
      const rest = candidates.filter((c) => !c.inRail);
      expect(rail.filter((c) => r(c.url) !== "cf-image").map((c) => c.url)).toEqual([]);
      expect(rest.filter((c) => r(c.url) !== null).map((c) => c.url)).toEqual([]);
    });
  });
});

// Group 2: /exhibitions page core.
// - Standalone <Nav> + <Footer>.
// - Hero mirrors home <HeroSummary>.
// - Two paths back to "/": logo and the hero "Back to all events" link. Nav
//   search stays on the page (Group 5, "nav search filters in place").
test.describe("/exhibitions page — hero + structure", () => {
  // All sub-checks share the same "/exhibitions loaded" precondition.
  // Navigation steps reload between to reset URL state.
  test("hero, structure, last-chance style, paths back to home", async ({ page }) => {
    // The no-data gate has already failed the run if this page is empty.
    await openPage(page, "/exhibitions");

    // Hero shape parity with home: "Singapore" in its own span + green inline {N} venues.
    await test.step("hero matches home pattern", async () => {
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toBeVisible();
      await expect(h1).toContainText("Exhibitions & Attractions in Singapore");
      await expect(h1.locator("span", { hasText: /^Singapore$/ }).first()).toBeVisible();

      const ongoingCount = h1.locator("span.tabular-nums, span[class*='tabular-nums']").first();
      await expect(ongoingCount).toBeVisible();
      expect(((await ongoingCount.textContent()) ?? "").trim()).toMatch(/^\d+$/);
      // #126: stat tail label is "ongoing" (these are runs, not venues).
      await expect(h1).toContainText("ongoing");
    });

    // Standalone-page check: Nav + Footer present (page used to render bare).
    await test.step("Nav + Footer present", async () => {
      await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
      await expect(page.getByRole("contentinfo").or(page.locator("footer"))).toBeVisible();
      await expect(page.getByText(/©\s*2026\s*SG Today/)).toBeVisible();
    });

    // The page opts in to Cloudflare Images: every ExhibitionCard image
    // (type sections, Last chance, Recently ended) carries `r=cf-image`.
    await test.step("card images ask the proxy for Cloudflare Images (r=cf-image)", async () => {
      const urls = await page
        .locator("main img[srcset]")
        .evaluateAll((els) =>
          els.flatMap((el) =>
            (el.getAttribute("srcset") ?? "").split(", ").map((c) => c.split(" ")[0]),
          ),
        );
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.filter((u) => new URL(u).searchParams.get("r") !== "cf-image")).toEqual([]);
    });

    // Last chance rail (when fixture has urgent events) uses rail-style cards.
    await test.step("Last chance rail style", async () => {
      const lastChance = page.locator("section[aria-label*='Last chance']");
      if ((await lastChance.count()) === 0) return;
      await expect(lastChance.first()).toBeVisible();
      await expect(lastChance.locator("a").first()).toBeVisible();
    });

    // Path-back-home #1: nav logo.
    await test.step("nav logo → /", async () => {
      await openPage(page, "/exhibitions");
      const logo = page
        .getByRole("navigation", { name: "Main navigation" })
        .locator('a[href="/"]')
        .first();
      await expect(logo).toBeVisible();
      await logo.click();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
    });

    // Path-back-home #2: hero "← Back to all events".
    await test.step("hero back link → /", async () => {
      await openPage(page, "/exhibitions");
      const backLink = page.getByRole("link", { name: /Back to all events/ });
      await expect(backLink).toBeVisible();
      await expect(backLink).toHaveAttribute("href", "/");
      await backLink.click();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/?(\?.*)?$/);
    });
  });
});

// Group 3: sticky filter strip (top-14, under h-14 nav). NOTE: backdrop-blur
// creates a containing block for fixed children — this is why the popover
// must portal to body (test9 covers anchoring).
test.describe("/exhibitions page — sticky filter", () => {
  test("sticks below nav on scroll + has glassmorphism backdrop", async ({ page }) => {
    await openPage(page, "/exhibitions");

    // The strip is found from the chip it holds: the chip's nearest
    // `position: sticky` ancestor, read from computed style, not class names.
    const allChip = page.getByRole("button", { name: /^All · \d+$/ });
    if ((await allChip.count()) === 0) {
      test.skip(true, "Sticky filter row not present (empty state).");
      return;
    }
    const strip = () =>
      allChip.evaluate((el) => {
        let node: Element | null = el;
        while (node && getComputedStyle(node).position !== "sticky") node = node.parentElement;
        if (!node) return null;
        const cs = getComputedStyle(node) as CSSStyleDeclaration & {
          webkitBackdropFilter?: string;
        };
        return {
          top: node.getBoundingClientRect().top,
          backdrop: cs.backdropFilter || cs.webkitBackdropFilter || "",
        };
      });

    // Sticks under the nav after scrolling past the hero.
    await test.step("sticks at top-14 after scroll", async () => {
      // 600px = past hero; waitForFunction guards smooth-scroll completion.
      await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY >= 500, undefined, { timeout: 3000 });
      const stuck = await strip();
      expect(stuck, "the All chip has no sticky ancestor").not.toBeNull();
      // Nav h-14 = 56px; strip clamps right under it.
      expect(Math.abs(stuck!.top - 56)).toBeLessThanOrEqual(2);
    });

    // Glass effect (backdrop-blur) keeps chip text readable over scrolling content.
    await test.step("backdrop-filter contains blur", async () => {
      expect((await strip())?.backdrop).toContain("blur");
    });
  });
});

// Group 4: chip filters.
// - Single-select with leading "All · N".
// - ?filter= URL sync (router.replace is async — use expect.poll, not bare expect(url)).
// - Active filter must NOT collapse type sections to a flat grid.
test.describe("/exhibitions page — chip filters", () => {
  // 4 sub-checks share /exhibitions baseline. Each click resets via re-toggle
  // back to All before the next step (no goto reload needed).
  test("toggle, zero-hide, applies to last chance, type sections stay", async ({ page }) => {
    await openPage(page, "/exhibitions");

    const allChip = page.getByRole("button", { name: /^All · \d+$/ });
    if ((await allChip.count()) === 0) {
      test.skip(true, "All chip not rendered (empty state).");
      return;
    }

    const otherChip = page
      .locator("button[aria-pressed]")
      .filter({ hasText: /·\s*\d+$/ })
      .filter({ hasNotText: /^All\s/ })
      .first();
    if ((await otherChip.count()) === 0) {
      test.skip(true, "No non-All chips rendered.");
      return;
    }

    // Round-trip All → other → All; re-click on active = deselect (toggle, not set).
    await test.step("single-select toggle (All ↔ other)", async () => {
      await expect(allChip).toBeVisible();
      await expect(allChip).toHaveAttribute("aria-pressed", "true");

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
    await test.step("zero-count chips are hidden", async () => {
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

    // Last chance was unfiltered; under "Free" it leaked paid events.
    // Now: every Last-chance title must appear in the filtered type sections.
    await test.step("filter applies to Last chance + type sections", async () => {
      const freeChip = page.getByRole("button", { name: /^Free · (\d+)$/ });
      if ((await freeChip.count()) === 0) return;
      const m = /·\s*(\d+)$/.exec((await freeChip.textContent()) ?? "");
      if (!m) return;
      const expectedCount = Number(m[1]);

      await freeChip.click();
      await page.waitForURL(/[?&]filter=free/);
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
      // Reset filter for the next step.
      await freeChip.click();
      await expect.poll(() => page.url(), { timeout: 3000 }).not.toMatch(/[?&]filter=/);
    });

    // Active chip must NOT collapse to a flat grid; type sections stay
    // (empty buckets self-hide via TypeSection).
    await test.step("type sections survive an active filter", async () => {
      const m = /·\s*(\d+)$/.exec((await otherChip.textContent()) ?? "");
      const filteredCount = m ? Number(m[1]) : 0;
      if (filteredCount === 0) return;

      await otherChip.click();
      await page.waitForURL(/[?&]filter=/);

      const typeSections = page.locator(
        "section[aria-label]:not([aria-label*='Last chance']):not([aria-label*='Exhibitions and Attractions'])",
      );
      expect(await typeSections.count()).toBeGreaterThanOrEqual(1);
    });
  });

  // Forced 0-match (impossible past visit window) — explicit empty-state
  // copy, not blank silence. Use 1900 dates: events with null end_time still
  // need start_time ≤ visit.to, which no real event satisfies.
  test("empty filter state shows 'No exhibitions match this filter.'", async ({ page }) => {
    await openPage(page, "/exhibitions?from=1900-01-01&to=1900-01-02");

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
    await openPage(page, "/exhibitions?from=2099-09-01&to=2099-09-30");

    const lastChance = page.locator("section[aria-label*='Last chance']");
    expect(await lastChance.count()).toBe(0);

    // RecentlyEnded uses <details>; identify by the "Recently ended" summary text.
    const recentlyEndedSummary = page.getByText(/^Recently ended\s*\(\d+\)$/);
    expect(await recentlyEndedSummary.count()).toBe(0);
  });

  // ?to=2026-05-29 (open-ended "any time up to 5/29") overlaps with today's
  // 7-day urgency window, so the *visibility predicate* must still pass: if
  // any urgent exhibitions exist within the filtered set, Last chance shows.
  //
  // Fixture-resilience: a baseline LC of N doesn't guarantee the filtered LC
  // is ≥ 1 — the filter can exclude all urgent rows (e.g. urgent ones are
  // outside the visit window, or the urgent rows are non-exhibitions like
  // OnePA training-academy courses which we explicitly exclude from
  // /exhibitions). So both baseline AND filtered fetches need skip-on-empty,
  // otherwise this test is a fixture trap. The real invariant is "Last
  // chance is opt-in by content", not "Last chance always renders when a
  // window overlaps urgency".
  test("close-by future visit keeps Last chance visible when fixture has urgent events", async ({
    page,
  }) => {
    await openPage(page, "/exhibitions");
    const baselineLC = page.locator("section[aria-label*='Last chance']");
    if ((await baselineLC.count()) === 0) {
      test.skip(true, "Fixture has no urgent events at baseline; nothing to verify.");
      return;
    }

    await openPage(page, "/exhibitions?to=2026-05-29");
    const lc = page.locator("section[aria-label*='Last chance']");
    if ((await lc.count()) === 0) {
      test.skip(
        true,
        "Fixture has urgent events but none fall inside the visit window; nothing to verify.",
      );
      return;
    }
    await expect(lc.first()).toBeVisible();
  });

  // Nav search on /exhibitions filters IN PLACE — no bounce to the home
  // page. Fixture-resilient: a guaranteed-no-match term proves the URL stays
  // put + the empty state renders; clearing restores the full page. (What a
  // match looks like is covered by unit tests against controlled fixtures.)
  test("nav search filters in place instead of bouncing home", async ({ page }) => {
    await openPage(page, "/exhibitions");
    const input = page.getByRole("searchbox", { name: /search events/i });
    test.skip((await input.count()) === 0, "No search input rendered.");

    // Type a no-match term → URL gains ?search= on /exhibitions (NOT /).
    await test.step("search stays on /exhibitions", async () => {
      await input.fill("zzz-no-match-term");
      await page.waitForURL(/\/exhibitions\?(?:.*&)?search=zzz-no-match-term/, { timeout: 5000 });
      await expect(page.getByText(/No exhibitions match/)).toBeVisible();
    });

    // Clear → param removed, same page, full list restored.
    await test.step("clearing restores the unfiltered page", async () => {
      await page.getByRole("button", { name: /clear search/i }).click();
      await expect.poll(() => page.url(), { timeout: 5000 }).not.toMatch(/[?&]search=/);
      expect(page.url()).toMatch(/\/exhibitions/);
      await expect(page.getByText(/No exhibitions match/)).toHaveCount(0);
    });
  });
});
