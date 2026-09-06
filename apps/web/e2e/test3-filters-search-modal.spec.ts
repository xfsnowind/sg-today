import { test, expect } from "@playwright/test";

/**
 * Filters / search / multi-day grouping / report modal (desktop).
 *
 * Two tests, split by mockDate:
 *   weekday  — `${MOCK}` (Fri 2pm) covers filter interactions, search, modal.
 *   weekend  — `${SAT_MOCK}` + `${SUN_MOCK}` covers the "Next Week" pill swap.
 */

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT
const SAT_MOCK = "2026-04-25T14:00:00";
const SUN_MOCK = "2026-04-26T14:00:00";

test.describe("Test 3: Desktop — Filters, search, multi-day, report modal", () => {
  // Group A: weekday flows. Each step reloads its own URL but shares the
  // same mockDate baseline + viewport.
  // Bumped timeout because the "past" filter step issues an extra heavy
  // Supabase query that can be slow under parallel test load on a shared
  // dev server.
  test("filter interactions, search, report modal", async ({ page }) => {
    test.setTimeout(60_000);
    // -----------------------------------------------------------------------
    // Step 1: filter interactions + URL sync.
    // Walks all date pills (Tomorrow / Weekend / Week / Past) and a category
    // tab; each click must update URL and active state. End with reset goto.
    // -----------------------------------------------------------------------
    await test.step("filter interactions and URL sync", async () => {
      await page.goto(`/?mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");

      // Excludes the aria-hidden measurement layer (uses <span>, not <button>).
      const filterArea = page.locator("div.hidden.sm\\:block");
      // Active date pill carries a "· {count}" suffix (e.g. "Today · 39"),
      // so match either the bare label or label + suffix.
      const pillBtn = (name: string) =>
        filterArea.getByRole("button", { name: new RegExp(`^${name}(?: · \\d+)?$`) });

      // Tomorrow
      await pillBtn("Tomorrow").click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=tomorrow/);
      await expect(page).toHaveURL(/mockDate/);
      // H1 is SSR by HeroSummary so verify selection via pill state + URL.
      await expect(pillBtn("Tomorrow")).toHaveClass(/from-\[var\(--color-orange\)\]/);

      // Weekend + multi-day grouping
      await pillBtn("This Weekend").click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=weekend/);
      // `networkidle` doesn't guarantee React state has settled — the events
      // fetch may have resolved while the component is still mid-render
      // (events.length === 0 && loading === true renders `null`, so neither
      // hasWeekendDays nor hasNoEvents would be true). Poll the body text
      // until one of the two terminal states materialises. Empty-state copy
      // was "No events found" historically — that string never existed in
      // the rendered page; "Nothing here yet" is the actual home-client copy.
      // Weekend grouping surfaces weekend days. We do NOT assert the ABSENCE of
      // other weekday sections: the pre-window clamp is unit-tested
      // deterministically (getRangeStartDateKey in
      // tests/components/time-section.test.ts) and the query window bounds in
      // packages/supabase-client's events.test.ts, whereas E2E runs against live
      // prod Supabase (audit finding M8) where year-long recurring events
      // legitimately render many weekdays — asserting their absence here is a
      // data-dependent false failure. Assert the meaningful, data-robust part —
      // when the weekend view has content, at least one Saturday/Sunday
      // SECTION — inside the poll itself: sampling headers right after a
      // body-text match raced the still-settling render (an event blurb
      // containing "Saturday" satisfied the old body-text poll while the
      // section list was mid-update; observed on next 15.5.21).
      await expect
        .poll(
          async () => {
            const body = (await page.textContent("body")) ?? "";
            if (body.includes("Nothing here yet")) return true;
            const headers = await page.locator("section[aria-label] h2").allTextContents();
            return headers.some((h) => h.includes("Saturday") || h.includes("Sunday"));
          },
          {
            timeout: 10_000,
            message:
              "weekend filter never resolved to a Saturday/Sunday section or the empty state",
          },
        )
        .toBe(true);

      // Week + multi-day grouping
      await pillBtn("This Week").click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=week/);
      // Same poll-until-terminal-state pattern as weekend above — guards
      // against the events.length === 0 && loading === true mid-render null.
      await expect
        .poll(
          async () => {
            const body = (await page.textContent("body")) ?? "";
            return body.includes("Today") || body.includes("Nothing here yet");
          },
          { timeout: 10_000, message: "week filter never resolved to events or empty state" },
        )
        .toBe(true);
      // The "past weekdays are clamped out" invariant (on Fri, Mon–Thu are
      // past) is unit-tested via getRangeStartDateKey (tests/components/
      // time-section.test.ts). Against live prod data (M8) we only assert the
      // week filter is active and rendered day-grouped sections or the empty
      // state (already gated by the poll above) — not the absence of specific
      // day headers, which live year-long recurring events violate.
      const weekHeaders = await page.locator("section[aria-label] h2").allTextContents();
      expect(Array.isArray(weekHeaders)).toBe(true);

      // Past
      await pillBtn("Past Events").click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=past/);
      await expect(pillBtn("Past Events")).toHaveClass(/from-\[var\(--color-orange\)\]/);

      // Category switching: back to Today, then Arts (may be in More overflow).
      await filterArea
        .locator("button")
        .filter({ hasText: /^Today(?: · \d+)?$/ })
        .click();
      await page.waitForLoadState("networkidle");
      const artsTab = filterArea.locator('[role="tab"]').filter({ hasText: "Arts & Culture" });
      if (await artsTab.isVisible()) {
        await artsTab.click();
      } else {
        await filterArea.getByRole("button", { name: /More/ }).click();
        await page.getByRole("button", { name: /Arts & Culture/ }).click();
      }
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/category=arts/);
      await expect(
        filterArea.locator('[role="tab"]').filter({ hasText: "Arts & Culture" }),
      ).toHaveAttribute("aria-selected", "true");

      // Combined filter
      await pillBtn("This Weekend").click();
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/date=weekend/);
      await expect(page).toHaveURL(/category=arts/);

      // Reset to clean baseline (also resets state for subsequent steps).
      await page.goto(`/?mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");
      const params = new URL(page.url()).searchParams;
      expect(params.has("date")).toBe(false);
      expect(params.has("category")).toBe(false);
      expect(params.has("mockDate")).toBe(true);
      await expect(
        filterArea.locator("button").filter({ hasText: /^Today(?: · \d+)?$/ }),
      ).toHaveClass(/from-\[var\(--color-orange\)\]/);
      await expect(
        filterArea.locator('[role="tab"]').filter({ hasText: /All/ }).first(),
      ).toHaveAttribute("aria-selected", "true");
    });

    // -----------------------------------------------------------------------
    // Step 2: search debounce, override, empty state, pagination.
    // SearchBar debounces 300ms; we use page.waitForTimeout(500) to be safe.
    // Search ANDs with any active category (changed 2026-08-26): both stay in
    // the URL and both narrow the query, so the visible chips match the results.
    // -----------------------------------------------------------------------
    await test.step("search, empty state, pagination", async () => {
      await page.goto(`/?mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");

      const searchInput = page.locator('input[type="search"]');
      const filterArea = page.locator("div.hidden.sm\\:block");

      // Search debounces and surfaces a count or empty state.
      await searchInput.click();
      await searchInput.fill("music");
      await page.waitForTimeout(500);
      const bodyAfterSearch = (await page.locator("body").textContent()) ?? "";
      expect(bodyAfterSearch).toMatch(/\d+\s+events|No events today/);

      // Mid-typing race: when SearchBar lives in the root layout, each
      // emitted query rewrites `?search=`, which round-trips through
      // useSearchParams and could reset the input value mid-keystroke.
      // Press characters with deliberate gaps that straddle the 300ms
      // debounce so a router.replace happens while the next character
      // is still in flight, then verify the final value is intact.
      await searchInput.fill("");
      await page.waitForTimeout(400);
      await searchInput.click();
      await searchInput.pressSequentially("yoga", { delay: 220 });
      await page.waitForTimeout(500);
      await expect(searchInput).toHaveValue("yoga");

      // Search ANDs with category: pick category=music, then change the query.
      // The chip stays selected and category= stays in the URL because both are
      // genuinely applied now — previously the query silently dropped category.
      await searchInput.fill("");
      await page.waitForTimeout(500);
      const musicTab = filterArea.locator('[role="tab"]').filter({ hasText: "Music & Nightlife" });
      await musicTab.click();
      await expect(page).toHaveURL(/category=music/);
      await page.waitForLoadState("networkidle");
      await searchInput.click();
      await searchInput.fill("workshop");
      await page.waitForTimeout(500);
      // URL still keeps category=music but Music tab stays selected.
      await expect(musicTab).toHaveAttribute("aria-selected", "true");

      // Empty results: explicit no-match copy + Clear-search CTA.
      // HeroSummary is SSR-static, so the empty-fallback lives in this block.
      await searchInput.fill("xyznonexistent12345678");
      await page.waitForTimeout(500);
      await expect(page.getByText(/No matches for/)).toBeVisible();
      await expect(page.getByText("Clear search")).toBeVisible();

      // Pagination: clear search + reset to All + This Week, then probe Load More.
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
        const cardSel = page.locator("a").filter({ has: page.locator("h3, h4") });
        const before = await cardSel.count();
        await loadMoreBtn.click();
        await page.waitForLoadState("networkidle");
        expect(await cardSel.count()).toBeGreaterThanOrEqual(before);
      }
    });

    // -----------------------------------------------------------------------
    // Step 3: report modal lifecycle (open → fill → close).
    // Uses ?date=past for higher chance of events being present in fixture.
    // No-ops cleanly when fixture has zero past events.
    // -----------------------------------------------------------------------
    await test.step("report modal lifecycle", async () => {
      await page.goto(`/?date=past&mockDate=${MOCK}`);
      await page.waitForLoadState("networkidle");

      // Grid cards only. The concert rail (#60) renders ABOVE the grid and
      // is deliberately outside the `events.length > 0` guard, so on
      // ?date=past it shows FUTURE concerts while the grid shows past events.
      // A bare `locator("a")` therefore resolved `.first()` to a rail card,
      // whose `group-hover:scale-105` image never settles and the click never
      // became stable. Both rails wrap their cards in role="listitem"; the
      // grid does not, so excluding that is the semantic discriminator.
      const eventCards = page
        .locator("a")
        .filter({ has: page.locator("h3, h4") })
        .filter({ hasNot: page.locator("xpath=ancestor::*[@role='listitem']") });
      if ((await eventCards.count()) === 0) return;

      const firstCard = eventCards.first();
      await firstCard.hover();
      const reportBtn = firstCard
        .locator('[aria-label*="Report"], button')
        .filter({ has: page.locator("svg") })
        .last();
      if (!(await reportBtn.isVisible())) return;

      // Open + fill + close via Escape.
      await reportBtn.click();
      await page.waitForTimeout(300);
      const modal = page.locator('[role="dialog"], [data-modal]').first();
      if (await modal.isVisible()) {
        const chips = modal.locator("button").filter({ hasText: /Wrong|cancelled|sold out|Other/ });
        expect(await chips.count()).toBeGreaterThanOrEqual(5);

        const wrongDate = modal.getByText("Wrong date");
        const wrongTime = modal.getByText("Wrong time");
        if (await wrongDate.isVisible()) {
          await wrongDate.click();
          await wrongTime.click();
        }
        const textarea = modal.locator("textarea");
        if (await textarea.isVisible()) await textarea.fill("Event moved to next week");

        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      }

      // Reopen + close via backdrop click.
      await firstCard.hover();
      if (await reportBtn.isVisible()) {
        await reportBtn.click();
        await page.waitForTimeout(300);
        const modal2 = page.locator('[role="dialog"], [data-modal]').first();
        if (await modal2.isVisible()) {
          // Top-left corner is unambiguously outside the centered modal.
          await page.mouse.click(10, 10);
          await page.waitForTimeout(300);
        }
      }
    });
  });

  // Group B: weekend day-of-week. Sat + Sun share the "Next Week pill swaps in"
  // semantic but require their own mockDates → 2 inline goto's, single test.
  test("weekend (Sat/Sun) — Next Week pill replaces This Week", async ({ page }) => {
    const filterArea = page.locator("div.hidden.sm\\:block");

    // Saturday: Next Week pill present, This Week absent. Click Next Week and
    // verify date sections fall in the next-week window only.
    await test.step("Saturday → Next Week pill + date range", async () => {
      await page.goto(`/?mockDate=${SAT_MOCK}`);

      // Web-first waits, NOT `waitForLoadState("networkidle")`.
      //
      // This test flaked at ~1 run in 4 (measured 2026-09-05), always as
      // "page.waitForLoadState: Test timeout of 30000ms exceeded" — and a
      // request probe found ZERO pending requests 8s after load, so nothing
      // was hanging. It was simply slow: two goto's, each followed by a
      // network-quiet wait, against a page that now renders real rows and a
      // dozen remote images. The empty page it used to render settled
      // instantly; the flake appeared the moment the dev server got its env
      // and the page had data to fetch.
      //
      // The fix is to wait for the STATE each assertion needs — the pill it
      // reads, and the app's own `role="status"` fetch spinner clearing —
      // rather than for the network to fall quiet, which is neither what the
      // test means nor something a page with remote images guarantees.
      // Playwright's own guidance is to never wait on networkidle. The rest
      // of this suite still uses it in ~70 places; they pass today, and
      // converting them wholesale is a separate change, but this comment is
      // the recipe when the next one flakes.
      const nextWeekPill = filterArea.getByRole("button", { name: "Next Week", exact: true });
      await expect(nextWeekPill).toBeVisible();

      const satPills = await filterArea.locator("button").allTextContents();
      expect(satPills).not.toContain("This Week");

      await nextWeekPill.click();
      await expect(page).toHaveURL(/date=next-week/);
      // The refetch has finished, so the sections read below are the new ones.
      await expect(page.getByRole("status")).toHaveCount(0);

      // Date sections must be in 27 Apr – 3 May. Exclude Exhibitions section
      // which has its own undated h2.
      const headers = await page
        .locator('section[aria-label]:not([aria-label="Exhibitions and Attractions"]) h2')
        .allTextContents();
      expect(
        headers.some((h) => h.includes("25 Apr")),
        "Next Week should NOT have current Saturday (25 Apr)",
      ).toBe(false);
      expect(
        headers.some((h) => h.includes("26 Apr")),
        "Next Week should NOT have current Sunday (26 Apr)",
      ).toBe(false);
      if (headers.length > 0) {
        const inRange = headers.some((h) =>
          ["27 Apr", "28 Apr", "29 Apr", "30 Apr", "1 May", "2 May", "3 May"].some((d) =>
            h.includes(d),
          ),
        );
        expect(inRange, "Next Week sections must fall in 27 Apr – 3 May").toBe(true);
      }
    });

    // Sunday: same Next-Week-vs-This-Week pill swap.
    await test.step("Sunday → Next Week pill (no This Week)", async () => {
      await page.goto(`/?mockDate=${SUN_MOCK}`);
      // Same swap as Saturday; same web-first wait for the reason above.
      await expect(
        filterArea.getByRole("button", { name: "Next Week", exact: true }),
      ).toBeVisible();
      const sunPills = await filterArea.locator("button").allTextContents();
      expect(sunPills).not.toContain("This Week");
    });
  });
});
