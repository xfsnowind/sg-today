/**
 * /admin/review must render a recurring event from its occurrences, not from the
 * parent row's placeholder span (2026-08-25).
 *
 * See tests/lib/admin/occurrence-summary.test.ts for the full incident write-up. In short:
 * "Fan Swap Zone at Kallang Wave Mall" showed `3 Oct 2026, 8:00 am to 22 Dec
 * 2026, 8:00 am` for an event that runs 9 discrete afternoons, because the page
 * only ever read `start_time`/`end_time` and never queried `event_occurrences`.
 *
 * The page renders over the shared in-memory PostgREST fake, so each test seeds
 * rows and reads the date cell an admin sees. The summary logic itself is
 * covered by unit tests in occurrence-summary.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

// `unstableTies`: rows that tie on every ordered column come back in an order
// that flips per request, as Postgres keeps no order across OFFSET pages.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("@/lib/supabase", () => ({ getSupabase: () => db.client }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import AdminReviewPage from "@/app/admin/review/page";

type Row = Record<string, unknown>;

/** An events row as the review listing reads it: live and awaiting review. */
function reviewRow(overrides: Row): Row {
  return {
    title: "Test Event",
    source: "sportshub",
    source_url: null,
    raw_date_text: null,
    // 3 Oct 2026, date only: SGT midnight, as PostgREST returns a timestamptz.
    start_time: "2026-10-02T16:00:00+00:00",
    end_time: null,
    review_status: "needs_review",
    deepseek_response: null,
    is_recurring: false,
    status: "active",
    created_at: "2026-08-25T00:00:00Z",
    ...overrides,
  };
}

/** One occurrence row per date, all at the same afternoon slot. */
function occurrences(eventId: string, dates: string[]): Row[] {
  return dates.map((date) => ({
    event_id: eventId,
    date,
    start_time: "12:00:00",
    end_time: "19:00:00",
  }));
}

// The incident's event: parent row first and last day as date-only (SGT
// midnight) placeholders, nine discrete 12pm-7pm afternoons as occurrences.
const FAN_SWAP = reviewRow({
  id: "fan-swap",
  title: "Fan Swap Zone at Kallang Wave Mall",
  start_time: "2026-10-02T16:00:00+00:00",
  end_time: "2026-12-21T16:00:00+00:00",
  is_recurring: true,
});
const FAN_SWAP_DATES = [
  "2026-10-03",
  "2026-10-17",
  "2026-10-18",
  "2026-11-28",
  "2026-11-29",
  "2026-12-17",
  "2026-12-19",
  "2026-12-20",
  "2026-12-22",
];

/** `n` dates two days apart from 2026-01-01: a series, never a span. */
function everyOtherDay(n: number): string[] {
  return Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 0, 1 + 2 * i)).toISOString().slice(0, 10),
  );
}

async function renderPage(seed: { events: Row[]; event_occurrences?: Row[] }) {
  db.reset({ event_occurrences: [], ...seed });
  render(<AdminReviewPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

describe("/admin/review occurrence rendering", () => {
  it("shows a recurring event's discrete days from event_occurrences", async () => {
    await renderPage({
      events: [FAN_SWAP],
      event_occurrences: occurrences("fan-swap", FAN_SWAP_DATES),
    });
    expect(await screen.findByText("9 dates")).toBeInTheDocument();
    expect(screen.getByText("3 Oct 2026 – 22 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("12:00 pm–7:00 pm")).toBeInTheDocument();
    // The parent's span is what the page showed before.
    expect(screen.queryByText("to 22 Dec 2026")).not.toBeInTheDocument();
  });

  it("reads occurrences only for rows marked is_recurring", async () => {
    // The flag decides which rows get the occurrence summary; a row without it
    // keeps its own start and end even when occurrence rows exist.
    await renderPage({
      events: [{ ...FAN_SWAP, is_recurring: false }],
      event_occurrences: occurrences("fan-swap", FAN_SWAP_DATES),
    });
    expect(screen.getByText("3 Oct 2026")).toBeInTheDocument();
    expect(screen.getByText("to 22 Dec 2026")).toBeInTheDocument();
    expect(screen.queryByText("9 dates")).not.toBeInTheDocument();
  });

  it("scopes the occurrence read to the events on the current page", async () => {
    // A bare select on event_occurrences would read the whole table; the page
    // only needs the parents it is about to render. A recurring row the listing
    // does not show (no review_status) holds 1,500 more occurrences: an
    // unscoped read takes two pages of 1,000 to get through them.
    const hidden = reviewRow({ id: "hidden", is_recurring: true, review_status: null });
    await renderPage({
      events: [FAN_SWAP, hidden],
      event_occurrences: [
        ...occurrences("fan-swap", FAN_SWAP_DATES),
        ...occurrences("hidden", everyOtherDay(1500)),
      ],
    });
    expect(await screen.findByText("9 dates")).toBeInTheDocument();
    expect(db.requests.filter((r) => r.table === "event_occurrences")).toEqual([
      expect.objectContaining({ range: [0, 999] }),
    ]);
  });

  it("orders occurrences by date", async () => {
    // PostgREST gives no order guarantee otherwise, so the two pages of a
    // 1,200-day read can repeat some days and skip others, and the first and
    // last day shown are wrong.
    await renderPage({
      events: [reviewRow({ id: "long", is_recurring: true })],
      event_occurrences: occurrences("long", everyOtherDay(1200)),
    });
    // 2026-01-01 to 2032-07-26, two days apart.
    expect(await screen.findByText("1 Jan 2026 – 26 Jul 2032")).toBeInTheDocument();
  });

  it("pages the occurrence read instead of trusting one clamped response", async () => {
    // PostgREST clamps every response at db-max-rows (1000). A page of 100
    // long-running series can exceed that, and a truncated read makes events
    // that DO have occurrences look like they have fewer.
    await renderPage({
      events: [reviewRow({ id: "long", is_recurring: true })],
      event_occurrences: occurrences("long", everyOtherDay(1200)),
    });
    expect(await screen.findByText("1200 dates")).toBeInTheDocument();
  });

  it("shows consecutive days as a span and gapped days as a series", async () => {
    // The span-vs-series decision comes from summarizeOccurrences: a run of
    // consecutive days is honestly a range, a run with gaps is not.
    await renderPage({
      events: [FAN_SWAP, reviewRow({ id: "week", title: "Week-long fair", is_recurring: true })],
      event_occurrences: [
        ...occurrences("fan-swap", FAN_SWAP_DATES),
        ...occurrences("week", ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]),
      ],
    });
    expect(await screen.findByText("4 days")).toBeInTheDocument();
    expect(screen.getByText("5 Oct 2026")).toBeInTheDocument();
    expect(screen.getByText("to 8 Oct 2026")).toBeInTheDocument();
    expect(screen.getByText("9 dates")).toBeInTheDocument();
  });

  it("suppresses the clock time on date-only placeholders", async () => {
    // SGT midnight is the date-only marker. Printing "12:00 am" for it implies
    // a start time no source published.
    await renderPage({
      events: [reviewRow({ start_time: "2026-10-02T16:00:00+00:00" })],
    });
    expect(screen.getByText("3 Oct 2026")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/12:00 am/);
  });

  it("shows a date-only visitsg card stored at SGT midnight as a date", async () => {
    // The shape PR #377 writes for a card the STB listing dates without a time
    // (`2026-12-24T16:00:00.000Z` for 25 Dec), read back through PostgREST.
    await renderPage({
      events: [
        reviewRow({
          source: "visitsg",
          start_time: "2026-12-24T16:00:00+00:00",
          end_time: "2027-01-01T16:00:00+00:00",
        }),
      ],
    });
    expect(screen.getByText("25 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("to 2 Jan 2027")).toBeInTheDocument();
  });

  it("prints 8:00 am for a real 08:00 SGT start, which is UTC midnight (#361)", async () => {
    // Deliberate change: UTC midnight used to read as date-only, because
    // sportshub (#183) and visitsg (#261) wrote date-only days that way. It is
    // also a real start time, and the public site shows it as 8:00 am. BNI's
    // Eventbrite session, 8:00 am to 10:00 am, lost its start time here.
    await renderPage({
      events: [
        reviewRow({
          source: "eventbrite",
          raw_date_text: "13 Aug 2026, 8:00 am - 10:00 am",
          start_time: "2026-08-13T00:00:00+00:00",
          end_time: "2026-08-13T02:00:00+00:00",
        }),
      ],
    });
    expect(screen.getByText("13 Aug 2026, 8:00 am")).toBeInTheDocument();
    expect(screen.getByText("to 13 Aug 2026, 10:00 am")).toBeInTheDocument();
  });

  it("prints the clock time when the start has one", async () => {
    // The old `formatSGT` helper always passed timeStyle: "short", which is what
    // turned a date-only placeholder into a confident "8:00 am". A real time
    // still shows.
    await renderPage({
      events: [reviewRow({ start_time: "2026-02-03T02:00:00Z" })],
    });
    expect(screen.getByText("3 Feb 2026, 10:00 am")).toBeInTheDocument();
  });

  it("flags a recurring row that has no occurrences at all", async () => {
    // The scraper demotes these (demoteOrphanRecurring), so one appearing here
    // means the demotion has not run yet — worth seeing, not worth hiding.
    await renderPage({ events: [reviewRow({ is_recurring: true })] });
    expect(await screen.findByText("recurring, no occurrences yet")).toBeInTheDocument();
  });
});
