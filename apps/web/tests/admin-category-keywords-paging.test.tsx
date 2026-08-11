/**
 * `/admin/category-keywords` must page through every row, not show the first
 * PostgREST page.
 *
 * The bug (measured 2026-08-10): the page issued one un-paged `select("*")`.
 * PostgREST clamps EVERY response at the project's `db-max-rows` (1000), so with
 * 1,491 rows in `category_keywords` the page displayed 1,000 and silently dropped
 * 491 (33%) — including the "N total" counter, which read 1000 and so gave no
 * hint anything was missing. Admins cannot review or delete a rule that isn't
 * rendered, which matters because this table is where DeepSeek's learned category
 * anchors land: the junk-anchor cleanup (`"2026" -> sports`, 3,247 events) was
 * found by SQL precisely because the UI couldn't show it.
 *
 * Same defect class as `loadCategoryKeywords` (scraper) and `fetchAllPages`
 * (supabase-client): a full-but-clamped page is indistinguishable from a short
 * final page, so exhaustion must be driven by the exact `count`, never by
 * "did I get fewer rows than I asked for".
 *
 * These tests drive the mock through `.range(from, to)` and assert the page
 * requests successive windows and makes rows from ALL of them reachable.
 *
 * Scope note: this file is about the FETCH. How many of the fetched rows the DOM
 * carries at once is render pagination, pinned separately in
 * `admin-category-keywords-pagination.test.tsx`. Keeping the two apart matters
 * because they pull in opposite directions — the fetch must be exhaustive, the
 * render must not be — and conflating them is how "fix the slow page" turns back
 * into "silently hide 491 rows".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";

const PAGE_SIZE = 1000;
const TOTAL = 1491;

function makeRow(i: number) {
  return {
    id: `k${i}`,
    // Keyword carries the index so a rendered row proves which page it came from.
    keyword: `keyword-${i}`,
    category: "music",
    source: i < PAGE_SIZE ? "sistic" : "onepa",
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: true,
    source_event_count: 1,
    last_used_at: null,
    created_at: "2026-04-15T08:00:00Z",
  };
}

const ALL_ROWS = Array.from({ length: TOTAL }, (_, i) => makeRow(i));

/** Records every (from, to) window the page asks for. */
const rangeCalls: Array<[number, number]> = [];

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
    from: () => {
      // Chainable stub: order() returns itself so the page's two .order() calls
      // work, and range() resolves with the clamped window + exact count.
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.order = chain;
      builder.range = (from: number, to: number) => {
        rangeCalls.push([from, to]);
        // Model the server honestly: never return more than db-max-rows, and
        // always report the exact total.
        const size = Math.min(to - from + 1, PAGE_SIZE);
        return Promise.resolve({
          data: ALL_ROWS.slice(from, from + size),
          count: TOTAL,
          error: null,
        });
      };
      builder.update = vi.fn();
      builder.delete = vi.fn();
      return builder;
    },
  }),
}));

const originalFetch = global.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  rangeCalls.length = 0;
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("/admin/category-keywords pages past the db-max-rows clamp", () => {
  it("requests more than one page when the table exceeds the cap", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());

    // One un-paged select is the bug. At 1,491 rows the walk needs 2 windows.
    expect(rangeCalls.length).toBeGreaterThanOrEqual(2);
    // Windows must be contiguous and non-overlapping, or rows go missing/double.
    for (let i = 1; i < rangeCalls.length; i++) {
      expect(rangeCalls[i][0]).toBe(rangeCalls[i - 1][1] + 1);
    }
  });

  it("shows the true total, not the clamped page size", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());

    // The counter read "1000 total" before the fix — the most misleading part,
    // since it looked like a complete number.
    await waitFor(() => expect(screen.getByText(new RegExp(`${TOTAL} total`))).toBeInTheDocument());
  });

  it("makes a row that lives BEYOND the first fetch page reachable", async () => {
    // SPEC CHANGE (render pagination): this used to assert `keyword-1200` was in
    // the initial DOM, which held only because the page rendered all 1,491 rows
    // at once. The render is now paginated, so immediate presence is the wrong
    // proxy — but the property being protected is unchanged and still load-bearing:
    // a row past the PostgREST clamp must be REACHABLE, because an admin cannot
    // delete a rule that renders on no page at all.
    //
    // Filtering to the source that only exists beyond the clamp is the sharpest
    // form of the check: it can only pass if the second fetch window was walked.
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());

    // "onepa" rows are all at index >= 1000, i.e. entirely in the second window.
    // The <option> existing at all proves those rows were loaded.
    const sourceFilter = screen.getByLabelText(/source filter/i) as HTMLSelectElement;
    expect(Array.from(sourceFilter.options).map((o) => o.value)).toContain("onepa");

    fireEvent.change(sourceFilter, { target: { value: "onepa" } });

    await waitFor(() => {
      // keyword-1000 leads the beyond-the-clamp group once filtered to it.
      expect(screen.getByText("keyword-1000")).toBeInTheDocument();
      // Scoped to the heading because "onepa" is also a source-filter <option>.
      expect(screen.getByRole("heading", { name: /onepa/ })).toBeInTheDocument();
    });
  });

  it("stops once the exact count is reached (no runaway loop)", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());

    // 1,491 rows at 1,000/page = exactly 2 requests. A count-driven walk must not
    // issue a third probe.
    expect(rangeCalls.length).toBe(2);
  });
});
