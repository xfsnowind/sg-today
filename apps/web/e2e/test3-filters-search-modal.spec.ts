import { test, expect } from "@playwright/test";
import { refetched } from "./gate";

/**
 * Filters / search / multi-day grouping (desktop).
 *
 * Two tests, split by mockDate:
 *   weekday  — `${MOCK}` (Fri 2pm) covers filter interactions and search.
 *   weekend  — `${SAT_MOCK}` + `${SUN_MOCK}` covers the "Next Week" pill swap.
 *
 * At this width the mobile <select>s are display:none, so role queries reach
 * only the desktop pills and tabs. Only the active date pill carries the
 * "· {count}" suffix ("Today · 39"), which is how these tests tell it apart.
 */

const MOCK = "2026-04-24T14:00:00"; // Fri 2pm SGT
const SAT_MOCK = "2026-04-25T14:00:00";
const SUN_MOCK = "2026-04-26T14:00:00";

test.describe("Test 3: Desktop — Filters, search, multi-day", () => {
  // Group A: weekday flows. Each step reloads its own URL but shares the
  // same mockDate baseline + viewport.
  // Bumped timeout because the "past" filter step issues an extra heavy
  // Supabase query that can be slow under parallel test load on a shared
  // dev server.
  test("filter interactions, search", async ({ page }) => {
    test.setTimeout(60_000);
    // A date pill by label, active ("Today · 39") or not ("Today").
    const pillBtn = (name: string) =>
      page.getByRole("button", { name: new RegExp(`^${name}(?: · [\\d,]+)?$`) });
    const activePill = (name: string) =>
      page.getByRole("button", { name: new RegExp(`^${name} · [\\d,]+$`) });
    const tab = (name: string | RegExp) =>
      page.getByRole("tablist", { name: "Event categories" }).getByRole("tab", { name });

    // -----------------------------------------------------------------------
    // Step 1: filter interactions + URL sync.
    // Walks all date pills (Tomorrow / Weekend / Week / Past) and a category
    // tab; each click must update URL and active state. Ends by clicking back
    // to the defaults.
    // -----------------------------------------------------------------------
    await test.step("filter interactions and URL sync", async () => {
      await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

      // Tomorrow
      await refetched(page, () => pillBtn("Tomorrow").click());
      await expect(page).toHaveURL(/date=tomorrow/);
      await expect(page).toHaveURL(/mockDate/);
      // H1 is SSR by HeroSummary so verify selection via pill state + URL.
      await expect(activePill("Tomorrow")).toBeVisible();

      // Weekend + multi-day grouping
      await refetched(page, () => pillBtn("This Weekend").click());
      await expect(page).toHaveURL(/date=weekend/);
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

      // Week + multi-day grouping: the list regroups by day, and on a Friday
      // the first day section is headed "Today". The time-of-day view has no
      // such heading. The "past weekdays are clamped out" invariant (on Fri,
      // Mon–Thu are past) is unit-tested via getRangeStartDateKey
      // (tests/components/time-section.test.ts); against live prod data (M8)
      // year-long recurring events would violate an absence check here.
      await refetched(page, () => pillBtn("This Week").click());
      await expect(page).toHaveURL(/date=week/);
      await expect(page.getByRole("heading", { level: 2, name: /Today/ })).toBeVisible();

      // Past
      await refetched(page, () => pillBtn("Past Events").click());
      await expect(page).toHaveURL(/date=past/);
      await expect(activePill("Past Events")).toBeVisible();

      // Category switching: back to Today, then Arts (may be in More overflow).
      await refetched(page, () => pillBtn("Today").click());
      const artsTab = tab("Arts & Culture");
      await refetched(page, async () => {
        if (await artsTab.isVisible()) {
          await artsTab.click();
        } else {
          await page.getByRole("button", { name: /^More/ }).click();
          await page.getByRole("button", { name: /Arts & Culture/ }).click();
        }
      });
      await expect(page).toHaveURL(/category=arts/);
      await expect(artsTab).toHaveAttribute("aria-selected", "true");

      // Combined filter
      await refetched(page, () => pillBtn("This Weekend").click());
      await expect(page).toHaveURL(/date=weekend/);
      await expect(page).toHaveURL(/category=arts/);

      // Reset to the defaults by clicking them: the URL drops date= and
      // category= and keeps mockDate.
      await refetched(page, () => pillBtn("Today").click());
      await refetched(page, () => tab(/All/).click());
      await expect.poll(() => new URL(page.url()).searchParams.has("date")).toBe(false);
      const params = new URL(page.url()).searchParams;
      expect(params.has("category")).toBe(false);
      expect(params.has("mockDate")).toBe(true);
      await expect(activePill("Today")).toBeVisible();
      await expect(tab(/All/)).toHaveAttribute("aria-selected", "true");
    });

    // -----------------------------------------------------------------------
    // Step 2: search debounce, category AND, empty state.
    // SearchBar debounces 300ms and writes ?search= itself.
    // Search ANDs with any active category (changed 2026-08-26): both stay in
    // the URL and both narrow the query, so the visible chips match the results.
    // -----------------------------------------------------------------------
    await test.step("search, category AND, empty state", async () => {
      await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

      const searchInput = page.locator('input[type="search"]');

      // The debounced query lands in the URL.
      await searchInput.click();
      await searchInput.fill("music");
      await expect(page).toHaveURL(/[?&]search=music/);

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
      const musicTab = tab("Music & Nightlife");
      await refetched(page, () => musicTab.click());
      await expect(page).toHaveURL(/category=music/);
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
    });
  });

  // Group B: weekend day-of-week. Sat + Sun share the "Next Week pill swaps in"
  // semantic but require their own mockDates → 2 inline goto's, single test.
  test("weekend (Sat/Sun) — Next Week pill replaces This Week", async ({ page }) => {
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
      // dozen remote images. The fix is to wait for the STATE each assertion
      // needs (e2e/README.md §8b).
      const nextWeekPill = page.getByRole("button", { name: "Next Week", exact: true });
      await expect(nextWeekPill).toBeVisible();
      await expect(page.getByRole("button", { name: /^This Week(?: · [\d,]+)?$/ })).toHaveCount(0);

      // Once the refetch has landed, the sections read below are the new ones.
      await refetched(page, () => nextWeekPill.click());
      await expect(page).toHaveURL(/date=next-week/);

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
      await expect(page.getByRole("button", { name: "Next Week", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^This Week(?: · [\d,]+)?$/ })).toHaveCount(0);
    });
  });
});
