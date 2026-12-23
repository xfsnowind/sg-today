/**
 * `/admin/review` paginates SERVER-side, and in doing so fixes a real
 * truncation.
 *
 * Why this page differs from the other two admin list pages:
 *
 *   1. It never used `fetchAllRows`. The listing query ended in a hard
 *      `.limit(100)` with no `count`, so once the review backlog passed 100 the
 *      surplus was not merely un-rendered — it was never FETCHED, and nothing on
 *      the page said so. Same silent-truncation class as the db-max-rows clamp
 *      bug, and worse in effect: an admin working the queue would see it go empty
 *      and conclude the backlog was clear.
 *   2. Its filtering is server-side (`.eq("review_status", filter)`), unlike the
 *      client-side chip filters on the other pages.
 *   3. Each row carries a `deepseek_response` JSON blob, so pulling every row
 *      client-side to slice it locally would trade one waste for another.
 *
 * So: request one page at a time via `.range()` with `count: "exact"`, and report
 * the exact total. Render pagination over 100 pre-truncated rows would have
 * LOOKED like it worked while still hiding the backlog.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import AdminReviewPage from "@/app/admin/review/page";

const TOTAL = 512;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/** Every (from, to) window the page requested, plus the filter in force. */
const rangeCalls: Array<{ from: number; to: number; reviewStatus: string | null }> = [];
/** Set when the page asks for a bounded slice via .limit() instead of .range(). */
let sawLimit = false;

function makeRow(i: number) {
  return {
    id: `e${i}`,
    title: `Event ${String(i).padStart(3, "0")}`,
    source: "eventbrite",
    source_url: null,
    raw_date_text: "3 Feb 2026",
    start_time: "2026-02-03T02:00:00Z",
    end_time: null,
    review_status: "needs_review",
    deepseek_response: null,
  };
}

const ALL_ROWS = Array.from({ length: TOTAL }, (_, i) => makeRow(i));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
    from: () => {
      const state: { reviewStatus: string | null } = { reviewStatus: null };
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.not = chain;
      builder.order = chain;
      builder.single = chain;
      builder.eq = (col: string, val: string) => {
        if (col === "review_status") state.reviewStatus = val;
        return builder;
      };
      builder.limit = () => {
        sawLimit = true;
        return builder;
      };
      builder.range = (from: number, to: number) => {
        rangeCalls.push({ from, to, reviewStatus: state.reviewStatus });
        return Promise.resolve({
          data: ALL_ROWS.slice(from, to + 1),
          count: TOTAL,
          error: null,
        });
      };
      return builder;
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  rangeCalls.length = 0;
  sawLimit = false;
});

async function renderLoaded() {
  render(<AdminReviewPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

function nav(name: RegExp): HTMLButtonElement {
  return within(screen.getAllByRole("navigation", { name: "Pagination" })[0]).getByRole("button", {
    name,
  }) as HTMLButtonElement;
}

describe("/admin/review server-side pagination", () => {
  it("requests a bounded window via .range(), not a blanket .limit()", async () => {
    await renderLoaded();
    expect(rangeCalls.length).toBeGreaterThan(0);
    expect(rangeCalls[0].from).toBe(0);
    // A hard .limit(100) is the truncation this replaces.
    expect(sawLimit).toBe(false);
  });

  it("reports the exact total so the backlog size is visible", async () => {
    // The old page could not show this at all: no count was requested, so 512
    // pending rows and 100 pending rows rendered identically.
    await renderLoaded();
    expect(document.body.textContent ?? "").toMatch(new RegExp(String(TOTAL)));
  });

  it("renders only the first window, not the whole backlog", async () => {
    await renderLoaded();
    expect(screen.getByText("Event 000")).toBeInTheDocument();
    expect(screen.queryByText("Event 499")).not.toBeInTheDocument();
  });

  it("fetches the NEXT window when paging forward", async () => {
    await renderLoaded();
    const firstWindow = rangeCalls.length;

    fireEvent.click(nav(/next page/i));

    await waitFor(() => {
      expect(rangeCalls.length).toBeGreaterThan(firstWindow);
      // The new window must start where the previous ended — a stride bug here
      // skips rows that then appear on no page at all.
      const last = rangeCalls[rangeCalls.length - 1];
      expect(last.from).toBe(rangeCalls[0].to + 1);
    });
    // And the rows it returned must actually render.
    await waitFor(() => expect(screen.queryByText("Event 000")).not.toBeInTheDocument());
  });

  it("reaches rows far beyond the old 100-row ceiling", async () => {
    // The point of the fix: row 500 was previously unreachable through the UI.
    await renderLoaded();
    fireEvent.click(nav(/last page/i));
    await waitFor(() => expect(screen.getByText(`Event ${TOTAL - 1}`)).toBeInTheDocument());
  });

  it("refetches from page 1 when the review-status filter changes", async () => {
    await renderLoaded();
    fireEvent.click(nav(/next page/i));
    await waitFor(() => expect(rangeCalls.length).toBeGreaterThan(1));

    fireEvent.click(screen.getByRole("button", { name: /confirmed/i }));

    await waitFor(() => {
      const last = rangeCalls[rangeCalls.length - 1];
      // Server-side filter applied AND the offset reset — asking the server for
      // rows 50-99 of a freshly filtered set would skip its first 50.
      expect(last.reviewStatus).toBe("confirmed");
      expect(last.from).toBe(0);
    });
  });
});
