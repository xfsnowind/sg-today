/**
 * `/admin/runs` date-range filter.
 *
 * Default is NEITHER bound set, meaning ALL data — the page must not invent a
 * window on load. That default is the reason this filter can be additive: the
 * page's existing behaviour (newest days first, paged) is exactly what "no
 * filter" produces.
 *
 * Why a small admin-local control rather than `components/date-range-picker.tsx`:
 *
 *   1. That component calls `useTranslations()`. The next-intl provider is
 *      mounted only under `app/[locale]/layout.tsx`, and middleware 308-redirects
 *      `/zh/admin*` back to `/admin*` because admin is deliberately not
 *      localized — so the hook would throw here.
 *   2. It hardcodes its lower bound to today or today−30d (`minDateIso`), while
 *      scraper history reaches back to April. It structurally cannot express the
 *      window this page needs.
 *   3. It fires `trackEvent()` on open/apply/clear. Admin actions are not product
 *      analytics.
 *
 * The filter and the pager have to COMPOSE, and the coupling is the interesting
 * part: changing the range must reset the page offset, because page 3 of an
 * unfiltered list and page 3 of a two-day filter describe different windows, and
 * keeping the index renders an empty page that reads as "no runs in this range".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

let requested: string[] = [];
/** What the fake route reports for its day-scan budget. */
let scanTruncated = false;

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

function rowsForDay(day: string) {
  return [
    ...["sistic", "eventbrite"].map((s) => makeRow(day, s, "02")),
    ...["visitsg", "gbtb", "nparks"].map((s) => makeRow(day, s, "04")),
  ];
}

/** Stands in for the route: filters days, then pages the filtered list. */
vi.mock("@/lib/admin-fetch", () => ({
  adminFetch: (url: string) => {
    requested.push(url);
    const p = new URL(url, "https://sgtoday.sg").searchParams;
    const from = p.get("from");
    const to = p.get("to");
    const pageSize = Number(p.get("pageSize")) || 7;
    const page = Number(p.get("page")) || 0;
    const inRange = DAYS.filter((d) => (!from || d >= from) && (!to || d <= to));
    const windowDays = inRange.slice(page * pageSize, page * pageSize + pageSize);
    return Promise.resolve({
      ok: true,
      json: async () => ({
        runs: windowDays.flatMap(rowsForDay),
        totalDays: inRange.length,
        from,
        to,
        scanTruncated,
      }),
    });
  },
}));

beforeEach(() => {
  requested = [];
  scanTruncated = false;
});

function lastQuery() {
  return new URL(requested.at(-1)!, "https://sgtoday.sg").searchParams;
}

/** Day SECTION headers only — see admin-runs-pagination.test.tsx for why. */
function dayShown(label: RegExp) {
  return screen.queryAllByText(label).some((el) => el.className.includes("font-semibold"));
}

function setRange(from: string, to: string) {
  fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: from } });
  fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: to } });
}

describe("/admin/runs date-range filter", () => {
  it("sends no date bounds on first load — the default is all data", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(requested.length).toBeGreaterThan(0));

    const q = new URL(requested[0], "https://sgtoday.sg").searchParams;
    // Not "from=<today-30d>". A default window is indistinguishable from missing
    // data to whoever opens the page.
    expect(q.get("from")).toBeNull();
    expect(q.get("to")).toBeNull();
  });

  it("re-queries with both bounds once a range is picked", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    setRange("2026-08-06", "2026-08-08");

    await waitFor(() => {
      expect(lastQuery().get("from")).toBe("2026-08-06");
      expect(lastQuery().get("to")).toBe("2026-08-08");
    });
  });

  it("renders only the filtered days", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    setRange("2026-08-06", "2026-08-08");

    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(false));
    expect(dayShown(/8 Aug/)).toBe(true);
    expect(dayShown(/6 Aug/)).toBe(true);
  });

  it("resets the page offset when the range changes", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    // Go to page 1 of the unfiltered list (9 days at 7/page).
    fireEvent.click(screen.getAllByRole("button", { name: /next page/i })[0]);
    await waitFor(() => expect(lastQuery().get("page")).toBe("1"));

    setRange("2026-08-11", "2026-08-13");

    // Page 1 of a 3-day filter is past the end; keeping the index would render
    // an empty page that reads as "no runs in this range".
    await waitFor(() => {
      expect(lastQuery().get("from")).toBe("2026-08-11");
      expect(lastQuery().get("page")).toBe("0");
    });
  });

  it("accepts a one-sided from with no to", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: "2026-08-12" } });

    // A half-open window is a legitimate question ("everything since the 12th"),
    // so it must not wait for the second bound to take effect.
    await waitFor(() => expect(lastQuery().get("from")).toBe("2026-08-12"));
    expect(lastQuery().get("to")).toBeNull();
    await waitFor(() => expect(dayShown(/11 Aug/)).toBe(false));
  });

  it("clears back to all data", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    setRange("2026-08-06", "2026-08-08");
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: /clear date/i }));

    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));
    expect(lastQuery().get("from")).toBeNull();
    expect(lastQuery().get("to")).toBeNull();
  });

  it("hides the Clear control while no range is set", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    // A live Clear with nothing to clear is a dead control; conditional render
    // rather than CSS `hidden` so assistive tech can't reach it either.
    expect(screen.queryAllByRole("button", { name: /clear date/i })).toHaveLength(0);
  });

  it("does not query an inverted range", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));
    const before = requested.length;

    setRange("2026-08-13", "2026-08-01");

    // from > to cannot contain anything. The page says so instead of firing a
    // request whose empty result would read as missing data.
    await waitFor(() => expect(screen.getByText(/from.*after.*to|invalid range/i)).toBeVisible());
    expect(requested.length).toBe(before + 1); // only the `from` edit, not the inverted pair
  });

  it("asks nothing while a year is being typed", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));
    const before = requested.length;

    // What Chromium's day input holds, key by key, while 2026 is typed into it.
    for (const year of ["0002", "0020", "0202", "2026"])
      fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: `${year}-08-12` } });

    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(false));
    expect(requested.slice(before)).toEqual([expect.stringContaining("to=2026-08-12")]);
  });

  it("says so when the day scan hit its budget, and points at the filter", async () => {
    scanTruncated = true;
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    // Measured on production: the unfiltered scan reaches 44 days (to 07-01) of
    // history going back to April. Without this the oldest rendered day reads as
    // the oldest day that exists — the same "the list just ends" ambiguity as the
    // original 200-row cap, and the fix (narrow with From) is not discoverable.
    const note = screen.getByRole("status", { name: /older history/i });
    expect(note).toBeVisible();
    expect(note.textContent).toMatch(/from/i);
  });

  it("drops the truncation note once the scan fits", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    expect(screen.queryAllByRole("status", { name: /older history/i })).toHaveLength(0);
  });

  it("keeps the pager working inside a filter", async () => {
    render(<AdminRunsPage />);
    await waitFor(() => expect(dayShown(/13 Aug/)).toBe(true));

    // 9 filtered days at 7/page = 2 pages, so Next stays live under the filter.
    setRange("2026-08-05", "2026-08-13");
    await waitFor(() => expect(lastQuery().get("from")).toBe("2026-08-05"));

    fireEvent.click(screen.getAllByRole("button", { name: /next page/i })[0]);

    await waitFor(() => {
      expect(lastQuery().get("page")).toBe("1");
      expect(lastQuery().get("from")).toBe("2026-08-05");
    });
  });
});
