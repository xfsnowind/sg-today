import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatTime, isNew } from "@/lib/event-utils";

// Fake "now" = 2026-04-15T06:00:00Z = 2026-04-15 14:00 SGT (Wednesday)
const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FAKE_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// formatTime
// ---------------------------------------------------------------------------
describe("formatTime", () => {
  // ---- SGT midnight + NO_TIME_SOURCES => null (placeholder/all-day events) ----
  describe("returns null for SGT midnight from NO_TIME_SOURCES", () => {
    // sportshub was REMOVED from this group on 2026-09-04 — see the
    // deliberate-change test below.
    const noTimeSources = ["esplanade", "natgallery", "visitsg"];
    for (const source of noTimeSources) {
      it(`returns null for source "${source}"`, () => {
        expect(formatTime("2026-04-15T00:00:00+08:00", null, source)).toBeNull();
      });
    }
  });

  it("returns a time string for SGT midnight from sportshub (deliberate 2026-09-04)", () => {
    // Pins the OLD behaviour as intentionally gone. Jay Chou and Maroon 5
    // rendered NO date and NO time on the live site, because an all-day
    // verdict makes getEventTimeDisplay return null and the date went with
    // it. Upstream publishes no time for these shows (no `icon-clock` on the
    // detail page), so midnight means "unknown", not "all day" — and the date
    // is known and worth showing. Same treatment, and same reasoning, as the
    // onepa case immediately below: surface the broken time in a time bucket
    // rather than hiding the row in /exhibitions.
    // Returns the DATE, not a clock time: midnight here is a placeholder for
    // "time unknown", so printing "12:00 am" would assert a start nobody
    // published. `toBeTruthy` alone would also pass on a wrong time string, so
    // assert the shape.
    const out = formatTime("2026-04-15T00:00:00+08:00", null, "sportshub");
    expect(out).toBeTruthy();
    expect(out).not.toMatch(/12:00\s*am/i);
    expect(out).toMatch(/15 Apr/);
  });

  it("returns a time string for SGT midnight from onepa (no longer a NO_TIME source)", () => {
    // Bandaid: if a real OnePA event ever hits SGT midnight (the carousel
    // doesn't generate this shape today), surface the broken time visibly in
    // a time bucket — same treatment as eventbrite/meetup — instead of
    // hiding it in /exhibitions.
    // Same shape as sportshub above — the row stays in a time bucket rather
    // than hiding in /exhibitions, and shows its date instead of a fake 12am.
    const onepa = formatTime("2026-04-15T00:00:00+08:00", null, "onepa");
    expect(onepa).toBeTruthy();
    expect(onepa).not.toMatch(/12:00\s*am/i);
  });

  it("returns null for SGT midnight from sistic", () => {
    expect(formatTime("2026-04-15T00:00:00+08:00", null, "sistic")).toBeNull();
  });

  // ---- Non-midnight events return a time string ----
  it("returns time string for non-midnight events", () => {
    // 2026-04-15T06:00:00Z = 14:00 SGT (same day as fake now)
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    expect(typeof result).toBe("string");
    // Should contain "2" and "pm" (2:00 pm SGT) — locale-dependent but hour12
    expect(result).toMatch(/2[:\s]?00\s*pm/i);
  });

  // ---- Time range when endStr provided and different from start ----
  it("returns time range when endStr provided and different from start", () => {
    // start = 14:00 SGT, end = 17:00 SGT (same day as fake now)
    const result = formatTime("2026-04-15T06:00:00Z", "2026-04-15T09:00:00Z", "eventbrite");
    expect(result).toBeTruthy();
    // Should contain en-dash separator between two times
    expect(result).toContain("\u2013"); // en-dash
  });

  // ---- Single time when endStr is null ----
  it("returns single time when endStr is null", () => {
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    expect(result).not.toContain("\u2013");
  });

  // ---- Single time when endStr is undefined ----
  it("returns single time when endStr is undefined", () => {
    const result = formatTime("2026-04-15T06:00:00Z", undefined, "eventbrite");
    expect(result).toBeTruthy();
    expect(result).not.toContain("\u2013");
  });

  // ---- Single time when endStr is SGT midnight (date-only marker) ----
  it("returns single time when endStr is SGT midnight (date-only marker)", () => {
    const result = formatTime("2026-04-15T06:00:00Z", "2026-04-16T00:00:00+08:00", "eventbrite");
    expect(result).toBeTruthy();
    // SGT midnight end is treated as date-only marker, so no range
    expect(result).not.toContain("\u2013");
  });

  // ---- Single time when endStr equals startStr ----
  it("returns single time when endStr equals startStr", () => {
    const result = formatTime("2026-04-15T06:00:00Z", "2026-04-15T06:00:00Z", "eventbrite");
    expect(result).toBeTruthy();
    // Same formatted time => no range shown
    expect(result).not.toContain("\u2013");
  });

  // ---- Date prefix for future-date events ----
  it("adds date prefix for future-date events (not today, not long-running)", () => {
    // 2026-04-16T06:00:00Z = tomorrow 14:00 SGT — future, not long-running
    const result = formatTime("2026-04-16T06:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    // Should contain " · " separator from datePrefix
    expect(result).toContain(" \u00b7 "); // middle dot
    // Should contain day-of-week abbreviation (Thu for April 16 2026)
    expect(result).toMatch(/Thu/i);
  });

  // ---- No date prefix for today's events ----
  it("no date prefix for today's events", () => {
    // Same day as fake now (2026-04-15 SGT)
    const result = formatTime("2026-04-15T03:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    // No middle dot separator
    expect(result).not.toContain("\u00b7");
  });

  // ---- No date prefix for long-running events (started > 1 day ago) ----
  it("no date prefix for long-running events (started > 1 day ago)", () => {
    // 2026-04-10T06:00:00Z = 5 days ago — long-running
    const result = formatTime("2026-04-10T06:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    // Should NOT have date prefix even though it's a different day
    expect(result).not.toContain("\u00b7");
  });

  // ---- Non-NO_TIME_SOURCE with UTC midnight returns time (8am SGT) ----
  it("non-NO_TIME_SOURCE with UTC midnight returns time (8am SGT)", () => {
    // UTC midnight = 8am SGT — not SGT midnight, so time is shown for any source
    const result = formatTime("2026-04-15T00:00:00Z", null, "eventbrite");
    expect(result).toBeTruthy();
    expect(result).toMatch(/8[:\s]?00\s*am/i);
  });

  // ---- Multi-day filter always shows date ----
  it("adds date prefix for today's events when dateFilter is 'weekend'", () => {
    // Same day as fake now (2026-04-15 SGT) — normally no date prefix
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite", "weekend");
    expect(result).toBeTruthy();
    expect(result).toContain("\u00b7"); // middle dot — date prefix present
    expect(result).toMatch(/Wed/i); // Apr 15 2026 is a Wednesday
  });

  it("adds date prefix for today's events when dateFilter is 'week'", () => {
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite", "week");
    expect(result).toBeTruthy();
    expect(result).toContain("\u00b7");
  });

  it("adds date prefix when dateFilter is 'range' \u2014 custom windows span days too (review F5)", () => {
    // A long-running event clamped under the range's first day section must
    // carry the same date cue it gets under the This Weekend preset.
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite", "range");
    expect(result).toBeTruthy();
    expect(result).toContain("\u00b7");
    expect(result).toMatch(/Wed/i);
  });

  it("no date prefix for today's events when dateFilter is 'today'", () => {
    const result = formatTime("2026-04-15T06:00:00Z", null, "eventbrite", "today");
    expect(result).toBeTruthy();
    expect(result).not.toContain("\u00b7");
  });
});

// ---------------------------------------------------------------------------
// isNew
// ---------------------------------------------------------------------------
describe("isNew (12h window — audit #116)", () => {
  it("returns true for event created less than 12 hours ago", () => {
    // 1 hour ago — well inside window
    const oneHourAgo = new Date(FAKE_NOW.getTime() - 3600000).toISOString();
    expect(isNew(oneHourAgo)).toBe(true);
  });

  it("returns true at 11h ago (just inside window)", () => {
    const elevenHoursAgo = new Date(FAKE_NOW.getTime() - 11 * 3600000).toISOString();
    expect(isNew(elevenHoursAgo)).toBe(true);
  });

  it("returns false for event created exactly 12 hours ago (edge)", () => {
    const exactly12h = new Date(FAKE_NOW.getTime() - 12 * 3600000).toISOString();
    expect(isNew(exactly12h)).toBe(false);
  });

  it("returns false for event created 13 hours ago", () => {
    const thirteenHoursAgo = new Date(FAKE_NOW.getTime() - 13 * 3600000).toISOString();
    expect(isNew(thirteenHoursAgo)).toBe(false);
  });

  it("returns false for event created more than 24 hours ago", () => {
    const twentyFiveHoursAgo = new Date(FAKE_NOW.getTime() - 25 * 3600000).toISOString();
    expect(isNew(twentyFiveHoursAgo)).toBe(false);
  });
});
