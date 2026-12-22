/**
 * /admin/review must not list dead rows (2026-08-10).
 *
 * Reported symptom: three seemingly identical "Professional Business Networking
 * Session with BNI Ambitious Singapore" cards under ?filter=auto_resolved, two of
 * them on the exact same 13 Aug 2026 08:00-10:00 slot.
 *
 * The data was fine. The organiser had published TWO Eventbrite listings for the
 * same session (source_id 1142164347309 and 1996432026935), so
 * UNIQUE(source, source_id) could not collapse them — and both the cancel-prune
 * and the dedup pass had already done their job:
 *
 *   1142164347309  13 Aug  status=active
 *   1996432026935  13 Aug  status=cancelled   <- delisted upstream
 *   1997146388610  27 Aug  status=active      <- genuinely a different session
 *
 * The review page simply never filtered on `status`, so a cancelled row rendered
 * next to the live one and looked like a duplicate. 49 rows carrying
 * status='duplicate' were leaking into the page the same way.
 *
 * The page renders over the shared in-memory PostgREST fake, seeded with the
 * three listings above, so each test asserts the cards an admin sees.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase();
});
const search = vi.hoisted(() => ({ query: "" }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => db.client }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.query),
}));

import AdminReviewPage from "@/app/admin/review/page";

type Row = Record<string, unknown>;

const BNI = "Professional Business Networking Session with BNI Ambitious Singapore";

/** An events row as the review listing reads it. */
function reviewRow(id: string, overrides: Row): Row {
  return {
    id,
    title: `Event ${id}`,
    source: "eventbrite",
    source_url: null,
    raw_date_text: null,
    start_time: "2026-08-13T00:00:00Z",
    end_time: null,
    review_status: "needs_review",
    deepseek_response: null,
    is_recurring: false,
    status: "active",
    created_at: "2026-08-10T00:00:00Z",
    ...overrides,
  };
}

// The organiser's three Eventbrite listings, as the database held them.
function bniListing(id: string, day: string, status: string, created: string): Row {
  return reviewRow(id, {
    title: BNI,
    raw_date_text: `${day} Aug 2026, 8:00 am - 10:00 am`,
    start_time: `2026-08-${day}T00:00:00Z`,
    end_time: `2026-08-${day}T02:00:00Z`,
    review_status: "auto_resolved",
    status,
    created_at: created,
  });
}
const BNI_LISTINGS = [
  bniListing("1142164347309", "13", "active", "2026-08-01T00:00:00Z"),
  bniListing("1996432026935", "13", "cancelled", "2026-08-02T00:00:00Z"), // delisted upstream
  bniListing("1997146388610", "27", "active", "2026-08-03T00:00:00Z"), // a different session
];

async function renderPage(events: Row[], query = "") {
  search.query = query;
  db.reset({ events, event_occurrences: [] });
  render(<AdminReviewPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

/** Each listed card's title, in page order. */
function cardTitles(): string[] {
  return screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent ?? "");
}

describe("/admin/review status filtering", () => {
  it("lists the live BNI session once, not beside its delisted twin", async () => {
    await renderPage(BNI_LISTINGS, "filter=auto_resolved");
    expect(screen.getAllByText(/^Raw: /).map((p) => p.textContent)).toEqual([
      "Raw: 27 Aug 2026, 8:00 am - 10:00 am",
      "Raw: 13 Aug 2026, 8:00 am - 10:00 am",
    ]);
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });

  it("restricts to active rows, which excludes cancelled and duplicate alike", async () => {
    // An allow-list (status = 'active') rather than a deny-list, so a future
    // status value can't silently start leaking into the page the way
    // `cancelled` and `duplicate` did.
    await renderPage([
      reviewRow("live", { status: "active" }),
      reviewRow("cancelled", { status: "cancelled" }),
      reviewRow("duplicate", { status: "duplicate" }),
      reviewRow("archived", { status: "archived" }),
    ]);
    expect(cardTitles()).toEqual(["Event live"]);
    expect(screen.getByText("1 total")).toBeInTheDocument();
  });

  it("still filters on review_status so the tab chips keep working", async () => {
    await renderPage([
      reviewRow("pending", { review_status: "needs_review", created_at: "2026-08-04T00:00:00Z" }),
      reviewRow("resolved", { review_status: "auto_resolved", created_at: "2026-08-03T00:00:00Z" }),
      reviewRow("confirmed", { review_status: "confirmed", created_at: "2026-08-02T00:00:00Z" }),
      reviewRow("unflagged", { review_status: null, created_at: "2026-08-01T00:00:00Z" }),
    ]);
    // The default tab is needs_review.
    expect(cardTitles()).toEqual(["Event pending"]);

    // "all" drops the review_status filter, but never lists a row that was
    // never flagged for review.
    fireEvent.click(screen.getByRole("button", { name: "all" }));
    await waitFor(() =>
      expect(cardTitles()).toEqual(["Event pending", "Event resolved", "Event confirmed"]),
    );
  });
});
