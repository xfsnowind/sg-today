/**
 * /admin/review rendered a recurring event as one continuous span (2026-08-25).
 *
 * Reported symptom: "Fan Swap Zone at Kallang Wave Mall" (sportshub) showed
 *   3 Oct 2026, 8:00 am  to  22 Dec 2026, 8:00 am
 * while the venue page lists 9 discrete afternoons, 12pm-7pm.
 *
 * Neither number was a parse failure. The scraper reads the AEM card's machine
 * `dates[]` array, sees the days are non-contiguous, and correctly stores a
 * RECURRING event with one `event_occurrences` row per listed day. What the page
 * showed was the parent row's `start_time`/`end_time` — first and last day, kept
 * as date-only UTC-midnight placeholders. `T00:00:00.000Z` renders as 8:00 AM in
 * Asia/Singapore, so the "8:00 am" was the +08:00 offset, not a real clock time.
 *
 * The page never queried `event_occurrences` at all, so a 9-afternoon series and
 * an 11-week continuous run were indistinguishable — and three of the four
 * "Multiple dates" rows in that digest looked broken for the same reason.
 *
 * These helpers keep the summary logic pure so the span-vs-series distinction is
 * unit-testable without driving the client component.
 */
import { describe, expect, it } from "vitest";
import { summarizeOccurrences, isDateOnlyPlaceholder } from "@/lib/admin/occurrence-summary";

describe("isDateOnlyPlaceholder", () => {
  it("flags SGT midnight whatever offset the string is written in", () => {
    expect(isDateOnlyPlaceholder("2026-10-03T00:00:00+08:00")).toBe(true);
    // The same instant as PostgREST returns a timestamptz, and as the scrapers
    // write it through lib/dates/sgt-time.ts.
    expect(isDateOnlyPlaceholder("2026-10-02T16:00:00+00:00")).toBe(true);
    expect(isDateOnlyPlaceholder("2026-10-02T16:00:00.000Z")).toBe(true);
  });

  it("does not flag 08:00 SGT, which is UTC midnight (#361)", () => {
    // Deliberate change: this used to be true, because sportshub (#183) and
    // visitsg (#261) wrote date-only days as UTC midnight. It is also a real
    // and common start time (an 8:00 am Eventbrite session), and the public
    // site (isSGTMidnight) shows it as 8:00 am.
    expect(isDateOnlyPlaceholder("2026-08-13T00:00:00Z")).toBe(false);
    expect(isDateOnlyPlaceholder("2026-08-13T00:00:00.000Z")).toBe(false);
    expect(isDateOnlyPlaceholder("2026-08-13T00:00:00+00:00")).toBe(false);
    expect(isDateOnlyPlaceholder("2026-08-13T08:00:00+08:00")).toBe(false);
  });

  it("does not flag a real clock time", () => {
    expect(isDateOnlyPlaceholder("2026-10-03T12:00:00+08:00")).toBe(false);
    // 20:00 SGT expressed in UTC — a genuine time, not a placeholder.
    expect(isDateOnlyPlaceholder("2026-10-03T12:00:00.000Z")).toBe(false);
  });

  it("treats unparseable input as not-a-placeholder rather than throwing", () => {
    expect(isDateOnlyPlaceholder("")).toBe(false);
    expect(isDateOnlyPlaceholder("not a date")).toBe(false);
  });
});

describe("summarizeOccurrences", () => {
  const FAN_SWAP = [
    "2026-10-03",
    "2026-10-17",
    "2026-10-18",
    "2026-11-28",
    "2026-11-29",
    "2026-12-17",
    "2026-12-19",
    "2026-12-20",
    "2026-12-22",
  ].map((date) => ({ date, start_time: "12:00:00", end_time: "19:00:00" }));

  it("reports a discrete-day count instead of a first-to-last span", () => {
    const s = summarizeOccurrences(FAN_SWAP);
    expect(s.kind).toBe("series");
    expect(s.count).toBe(9);
    // The span is what the page used to show on its own; it must stay available
    // as context but must never be the whole story.
    expect(s.firstDate).toBe("2026-10-03");
    expect(s.lastDate).toBe("2026-12-22");
  });

  it("surfaces the shared clock time the parent placeholder hid", () => {
    // Every occurrence is 12:00-19:00, so the series HAS a real time even though
    // the parent row's start_time is a midnight placeholder. This is the single
    // most useful thing the page can add.
    expect(summarizeOccurrences(FAN_SWAP).sharedTime).toBe("12:00:00-19:00:00");
  });

  it("reports no shared time when the days genuinely differ", () => {
    const mixed = [
      { date: "2026-10-03", start_time: "12:00:00", end_time: "19:00:00" },
      { date: "2026-10-04", start_time: "09:00:00", end_time: "21:00:00" },
    ];
    expect(summarizeOccurrences(mixed).sharedTime).toBeNull();
  });

  it("calls a contiguous run a span, not a series", () => {
    // National Stadium Experience: 29 Aug - 20 Sep 2026 really is every day, so
    // a first->last span is the honest summary and the count adds nothing.
    const contiguous = Array.from({ length: 23 }, (_, i) => ({
      date: `2026-09-${String(i + 1).padStart(2, "0")}`,
      start_time: null,
      end_time: null,
    }));
    const s = summarizeOccurrences(contiguous);
    expect(s.kind).toBe("span");
    expect(s.count).toBe(23);
  });

  it("sorts unordered rows before deciding contiguity", () => {
    // PostgREST returns rows in no guaranteed order without an .order() clause.
    const shuffled = [
      { date: "2026-10-02", start_time: null, end_time: null },
      { date: "2026-10-01", start_time: null, end_time: null },
      { date: "2026-10-03", start_time: null, end_time: null },
    ];
    const s = summarizeOccurrences(shuffled);
    expect(s.kind).toBe("span");
    expect(s.firstDate).toBe("2026-10-01");
    expect(s.lastDate).toBe("2026-10-03");
  });

  it("handles a single occurrence", () => {
    const s = summarizeOccurrences([
      { date: "2026-10-03", start_time: "12:00:00", end_time: null },
    ]);
    expect(s.kind).toBe("single");
    expect(s.count).toBe(1);
    expect(s.sharedTime).toBe("12:00:00");
  });

  it("returns an empty summary for no occurrences, so callers can skip the UI", () => {
    const s = summarizeOccurrences([]);
    expect(s.kind).toBe("none");
    expect(s.count).toBe(0);
    expect(s.firstDate).toBeNull();
  });

  it("ignores rows with a missing date rather than crashing the page", () => {
    const s = summarizeOccurrences([
      { date: "2026-10-03", start_time: null, end_time: null },
      { date: "", start_time: null, end_time: null },
    ] as Array<{ date: string; start_time: string | null; end_time: string | null }>);
    expect(s.count).toBe(1);
  });
});
