/**
 * `/admin/runs` pages its history a DAY-WINDOW at a time, server-side.
 *
 * This is the fourth admin list page to gain a pager and it matches NEITHER of
 * the two existing kinds:
 *
 *   - not the RENDER pagination of `/admin/category-keywords` + `/admin/rules`
 *     (those load everything and bound only the render), because `scraper_runs`
 *     holds 3,137 rows and each carries an `extraction_report` JSON blob with a
 *     `failed_events` array — loading the full history client-side to slice it
 *     locally would be far more payload than the page ever shows;
 *   - not the row-offset `.range()` of `/admin/review`, because this page
 *     clusters rows into SESSIONS by a 30-minute `started_at` gap. A row-offset
 *     window can land mid-cluster, and a split session is not a smaller session
 *     but a wrong one: it would render a slow group with 6 sources instead of 13
 *     and total its events from those 6.
 *
 * So the page unit is a day. The rationale and the route-side contract live in
 * `tests/api-runs-paging.test.ts`; this file pins the UI half.
 *
 * The bug being fixed is a real truncation, same class as the `/admin/review`
 * `.limit(100)`: the route's bare `.limit(200)` covered only ~4 days (18+ rows
 * per day across the three cron slots), so on 2026-08-13 the page showed
 * 08-10..08-13 out of history reaching back to April — and simply ended, with
 * nothing saying more existed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/** Every /admin/api/runs URL the page requested, in order. */
let requested: string[] = [];
/** Days the fake backend holds, newest first. */
const DAYS = [
  "2026-08-13",
  "2026-08-12",
  "2026-08-11",
  "2026-08-10",
  "2026-08-09",
  "2026-08-08",
  "2026-08-07",
  "2026-08-06",
  "2026-08-05",
];

function makeRow(day: string, source: string, hour: string) {
  return {
    id: `${day}-${source}`,
    source,
    started_at: `${day}T${hour}:00:00+08:00`,
    finished_at: `${day}T${hour}:05:00+08:00`,
    status: "success",
    events_found: 10,
    events_created: 2,
    events_updated: 8,
    error_message: null,
    extraction_report: null,
  };
}

/** Two sessions a day: the 02:00 SGT fast group and the 04:00 SGT slow group. */
function rowsForDay(day: string) {
  return [
    ...["sistic", "eventbrite"].map((s) => makeRow(day, s, "02")),
    ...["visitsg", "gbtb", "nparks"].map((s) => makeRow(day, s, "04")),
  ];
}

vi.mock("@/lib/admin-fetch", () => ({
  adminFetch: (url: string) => {
    requested.push(url);
    const params = new URL(url, "https://sgtoday.sg").searchParams;
    const pageSize = Number(params.get("pageSize")) || 7;
    const page = Number(params.get("page")) || 0;
    const windowDays = DAYS.slice(page * pageSize, page * pageSize + pageSize);
    return Promise.resolve({
      ok: true,
      json: async () => ({
        runs: windowDays.flatMap(rowsForDay),
        totalDays: DAYS.length,
      }),
    });
  },
}));

beforeEach(() => {
  requested = [];
});

/**
 * The pager renders above AND below the list, so role queries match twice by
 * design. Take the first — a state that differed between the two would be a real
 * bug, and the disabled-edge test below asserts on all of them.
 */
function nav(name: RegExp) {
  return within(screen.getAllByRole("navigation", { name: "Pagination" })[0]).getByRole("button", {
    name,
  });
}

/**
 * The day label appears both as the section header and inside each session row's
 * timestamp, so a text query matches several nodes. Assert on presence/absence of
 * ANY match — which day-window is on screen is the actual subject here.
 */
function dayShown(label: RegExp) {
  // Scoped to the day SECTION HEADERS. A bare text query also hits the header's
  // "Updated <now>" stamp, which renders the real current date and so matched
  // today's label on every page regardless of the window on screen.
  return screen.queryAllByText(label).some((el) => el.className.includes("font-semibold"));
}

describe("/admin/runs pagination", () => {
  it("asks the server for a bounded day window instead of the whole table", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(requested.length).toBeGreaterThan(0));

    // The fix is that the page NAMES its window. The old page issued a bare
    // /admin/api/runs and got whatever the route's limit(200) happened to cover.
    const url = new URL(requested[0], "https://sgtoday.sg");
    expect(url.searchParams.get("page")).toBe("0");
    expect(url.searchParams.get("pageSize")).toBeTruthy();
  });

  it("shows the total day count so the history's real depth is visible", async () => {
    render(<AdminRunsPage />);

    // 9 days here; in production 3,137 rows over four months. The number is the
    // whole point: without it the list just ending reads as "that is all there
    // is", which is exactly how the 200-row cap stayed invisible.
    // Both pagers carry it (top and bottom), hence getAllByText.
    await waitFor(() => expect(screen.getAllByText(/9 days/i).length).toBeGreaterThan(0));
  });

  it("requests the next window when Next is clicked", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    fireEvent.click(nav(/next/i));

    await waitFor(() => {
      const last = new URL(requested.at(-1)!, "https://sgtoday.sg");
      expect(last.searchParams.get("page")).toBe("1");
    });
  });

  it("renders the older window's days after paging", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    fireEvent.click(nav(/next/i));

    // pageSize 7 → page 1 holds 08-06 and 08-05, the days the old cap hid.
    // Wait on the OLD day going away: that is what proves the window was
    // replaced rather than appended to.
    await waitFor(() => expect(dayShown(/\b13 Aug/)).toBe(false));
    expect(dayShown(/\b5 Aug/)).toBe(true);
  });

  it("disables Prev on the first window and Next on the last", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    // Assert on EVERY pager: a disabled state on only one of the two would be a
    // real bug, and taking [0] everywhere would hide it.
    for (const b of screen.getAllByRole("button", { name: /prev/i })) {
      expect(b).toBeDisabled();
    }
    for (const b of screen.getAllByRole("button", { name: /next/i })) {
      expect(b).toBeEnabled();
    }

    fireEvent.click(nav(/next/i));
    await waitFor(() => expect(dayShown(/5 Aug/)).toBe(true));

    for (const b of screen.getAllByRole("button", { name: /next/i })) {
      expect(b).toBeDisabled();
    }
  });

  it("re-requests page 0 when the page size changes", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    fireEvent.click(nav(/next/i));
    await waitFor(() => expect(dayShown(/5 Aug/)).toBe(true));

    fireEvent.change(screen.getByLabelText(/days per page/i), { target: { value: "3" } });

    // Staying on page 1 under a new page size asks for a different stretch of
    // history than the one on screen — the offset must reset with the size.
    await waitFor(() => {
      const last = new URL(requested.at(-1)!, "https://sgtoday.sg");
      expect(last.searchParams.get("pageSize")).toBe("3");
      expect(last.searchParams.get("page")).toBe("0");
    });
  });
});
