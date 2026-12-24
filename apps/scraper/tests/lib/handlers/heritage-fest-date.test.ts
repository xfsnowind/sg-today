import { describe, it, expect } from "vitest";

import {
  parseHeritageFestDate,
  looksLikeHeritagePlaceholder,
} from "../../../src/lib/handlers/heritage-fest-date.js";

// Audit 2026-06-21 — P2a: heritage-fest parser bugs covering 2 events.
//
//   B1 — "A Librarian's World | More Than Shipping" prose `"2 May • 11:00am"`
//   landed as DB 2027-05-02 because `inferYear` applied a 31-day grace, then
//   rolled forward when 2 May was 50 days past today (2026-06-21).
//
//   B2 — "Archaeology 101!" prose `"21 May, 28 May, 4, 11 Jun • 10:00am"`
//   landed as DB 2026-05-21 (the first session, already past). Per-day
//   inferYear also rolled 28 May to 2027 → phantom 2027-05-28 occurrence.
//
// Fixes:
//   1. Widen grace 31 → 120 days so a festival programme listed mid-year
//      still resolves to the current edition's year.
//   2. Apply year as a cluster — if any day in the prose lies inside grace,
//      all days share that year (prevents per-day year-roll splits).
//   3. Pick the FIRST UPCOMING session as start_time, not the earliest
//      (which may already be past).
describe("parseHeritageFestDate (P2a audit follow-ups)", () => {
  it("widens grace so a mid-year programme keeps the current edition year (B1)", () => {
    // 2 May is 50 days before today (2026-06-21) — past the old 31-day grace
    // but inside the new 120-day grace. Year MUST be 2026, not 2027.
    const r = parseHeritageFestDate("2 May • 11:00am", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-05-02T11:00:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(false);
  });

  it("picks first-upcoming session as start_time when prose has past+future days (B2)", () => {
    // Same-month multi-date prose ("9, 16, 23 May" is the canonical
    // heritage-fest shape that the current regex handles). Scrape at 2026-05-20
    // — 9 May (11d past), 16 May (4d past), 23 May (3d future). Earliest-pick
    // wrote 9 May; fix picks the next upcoming session (23 May).
    //
    // Note: the audit's "Archaeology 101!" case has multi-month prose
    // ("21 May, 28 May, 4, 11 Jun • 10:00am") which the current
    // parseHeritageFestDate regex only partially parses (captures "21 May"
    // as a single date, dropping the Jun half). The first-upcoming logic
    // is correct but won't fire on that specific event until the regex is
    // widened to capture multi-month comma lists — tracked as a follow-up.
    const r = parseHeritageFestDate("9, 16, 23 May • 10:00am", new Date("2026-05-20T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-05-23T10:00:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(true);
  });

  it("applies cluster-uniform year across multi-date prose (no per-day phantom)", () => {
    // Same-month multi-date prose where the OLD 31-day grace would split
    // the cluster. now=2026-06-25; days are "21, 23, 25 May" (35d, 33d, 31d
    // past). Under OLD inferYear: 21+23 May would roll to 2027 while 25 May
    // (exactly 31d past, boundary-inclusive) stayed at 2026 → phantom
    // 2027-05-21 / 2027-05-23 occurrences. Under NEW cluster-uniform year:
    // 25 May lies in grace → all three days share year 2026.
    const r = parseHeritageFestDate("21, 23, 25 May • 10:00am", new Date("2026-06-25T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.occurrences).toBeDefined();
    expect(r!.occurrences!.length).toBe(3);
    for (const occ of r!.occurrences!) {
      expect(occ.date).toMatch(/^2026-/);
    }
  });

  it("rolls to next year when ALL days lie well past the widened grace", () => {
    // "10 Jan • 09:00am" with now=2026-06-21 → 10 Jan is 162 days past today.
    // 162 > 120-day grace, and there's no future-side day to anchor the
    // cluster to current year. Year MUST roll to 2027.
    const r = parseHeritageFestDate("10 Jan • 09:00am", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2027-01-10T09:00:00+08:00").toISOString());
  });

  it("preserves single-future-date semantics (regression)", () => {
    // No grace logic should affect a date already in the future.
    const r = parseHeritageFestDate("15 Aug • 02:30pm", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-08-15T14:30:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(false);
  });

  // Audit 2026-06-22 (P4e follow-up): three heritage-fest events landed in
  // DB with start_time = today because the parser bailed on ranges and the
  // SKIP_DEEPSEEK=1 audit mode couldn't run the DeepSeek backstop. Behaviour
  // change — ranges now produce a (start_time, end_time) pair natively so
  // the hardcoded path covers them without DeepSeek dependency.
  //
  // The prior "bails on date ranges" assertion is intentionally REMOVED;
  // its replacement set below documents the new contract.
  it("parses same-month day range as start/end pair (P4e B1: 1 - 24 May)", () => {
    const r = parseHeritageFestDate("1 - 24 May • 10:30am", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-05-01T10:30:00+08:00").toISOString());
    expect(r!.end_time).toBe(new Date("2026-05-24T23:59:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(false);
    expect(r!.occurrences).toBeUndefined();
  });

  it("parses multi-month day range as start/end pair (P4e B2: 24 Apr - 24 May)", () => {
    const r = parseHeritageFestDate("24 Apr - 24 May • 10:00am", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-04-24T10:00:00+08:00").toISOString());
    expect(r!.end_time).toBe(new Date("2026-05-24T23:59:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(false);
  });

  it("parses 2-day range as start/end pair (P4e B3: 16 - 17 May)", () => {
    const r = parseHeritageFestDate("16 - 17 May • 10:00am", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-05-16T10:00:00+08:00").toISOString());
    expect(r!.end_time).toBe(new Date("2026-05-17T23:59:00+08:00").toISOString());
    expect(r!.is_recurring).toBe(false);
  });

  it("range without time falls back to SGT midnight start + 23:59 end", () => {
    const r = parseHeritageFestDate("1 - 24 May", new Date("2026-06-21T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.start_time).toBe(new Date("2026-05-01T00:00:00+08:00").toISOString());
    expect(r!.end_time).toBe(new Date("2026-05-24T23:59:00+08:00").toISOString());
  });

  it("still bails on mixed range+list shapes the regex can't disambiguate", () => {
    // "15 - 16, 23 May" — a range AND a comma list in the same prose isn't a
    // pattern we expand; leave for DeepSeek backstop.
    expect(
      parseHeritageFestDate("15 - 16, 23 May • 10:00am", new Date("2026-06-21T00:00:00Z")),
    ).toBeNull();
  });

  // D-1 (follow-up from P2a) — multi-month comma-separated date lists.
  // The prior single-regex parser captured only the FIRST month group in
  // prose like "21 May, 28 May, 4, 11 Jun • 10:00am", landing only "21 May"
  // as the sole occurrence. Multi-pass parsing now picks up every
  // (day-list + month) segment and combines into a flat occurrence list.
  it("parses multi-month comma list (D-1 audit B2 actual prose)", () => {
    // "Archaeology 101!" prose. Mid-schedule scrape simulated at 2026-06-02
    // (after 28 May, before 4 Jun) — expect 4 occurrences (21+28 May,
    // 4+11 Jun) AND start_time = first upcoming = 4 Jun.
    const r = parseHeritageFestDate(
      "21 May, 28 May, 4, 11 Jun • 10:00am",
      new Date("2026-06-02T00:00:00Z"),
    );
    expect(r).not.toBeNull();
    expect(r!.is_recurring).toBe(true);
    expect(r!.occurrences).toBeDefined();
    expect(r!.occurrences!.length).toBe(4);
    expect(r!.occurrences!.map((o) => o.date).sort()).toEqual([
      "2026-05-21",
      "2026-05-28",
      "2026-06-04",
      "2026-06-11",
    ]);
    expect(r!.start_time).toBe(new Date("2026-06-04T10:00:00+08:00").toISOString());
  });

  it("parses mixed single-day + comma-list within the same prose (D-1)", () => {
    // "9 May, 16, 23 May • 03:30pm" — first segment is "9 May" (1 day),
    // second is "16, 23 May" (2 days). Multi-pass parser must merge into
    // 3 occurrences sharing the same time. Scrape simulated at 2026-04-15.
    const r = parseHeritageFestDate(
      "9 May, 16, 23 May • 03:30pm",
      new Date("2026-04-15T00:00:00Z"),
    );
    expect(r).not.toBeNull();
    expect(r!.is_recurring).toBe(true);
    expect(r!.occurrences!.map((o) => o.date).sort()).toEqual([
      "2026-05-09",
      "2026-05-16",
      "2026-05-23",
    ]);
    expect(r!.start_time).toBe(new Date("2026-05-09T15:30:00+08:00").toISOString());
  });

  it("preserves single-month behaviour when prose only has one month group (D-1 regression)", () => {
    // The classic same-month list — must still produce 3 occurrences.
    const r = parseHeritageFestDate("9, 16, 23 May • 10:00am", new Date("2026-04-15T00:00:00Z"));
    expect(r).not.toBeNull();
    expect(r!.occurrences!.length).toBe(3);
  });
});

describe("parseHeritageFestDate", () => {
  const NOW = new Date("2026-04-01T00:00:00.000Z");

  it("parses a single date + time", () => {
    const r = parseHeritageFestDate("23 May • 09:30am", NOW);
    expect(r).not.toBeNull();
    expect(r!.raw_date_text).toBe("23 May • 09:30am");
    expect(r!.start_time).toBe("2026-05-23T01:30:00.000Z"); // 09:30 SGT = 01:30 UTC
    expect(r!.is_recurring).toBe(false);
  });

  it("parses a comma list of days sharing one month + time into occurrences", () => {
    const r = parseHeritageFestDate("9, 16, 23 May • 03:30pm", NOW);
    expect(r).not.toBeNull();
    expect(r!.is_recurring).toBe(true);
    expect(r!.occurrences).toHaveLength(3);
    expect(r!.occurrences!.map((o) => o.date)).toEqual(["2026-05-09", "2026-05-16", "2026-05-23"]);
    // Occurrence start_time is SGT-local HH:MM (downstream renders it as
    // `${date}T${start_time}+08:00`). 03:30pm → "15:30".
    expect(r!.occurrences![0].start_time).toBe("15:30");
  });

  // `event_occurrences.date` refuses "2026-05-45", and with it every session of the event.
  it("takes no number for a day that no month has", () => {
    const r = parseHeritageFestDate("Gallery 45, 23 May, 0, 30 May • 10:00am", NOW);
    expect(r!.occurrences!.map((o) => o.date)).toEqual(["2026-05-23", "2026-05-30"]);
  });

  it("infers the year as the nearest sensible future edition when prose has no year", () => {
    // now = 2026-04-01, "9 May" → 2026 (upcoming this year)
    const r = parseHeritageFestDate("9 May • 10:00am", NOW);
    expect(r!.start_time.startsWith("2026-05-09")).toBe(true);
  });

  it("rolls a long-past month to next year", () => {
    // now = 2026-12-01, "9 Jan" already passed in 2026 → roll to 2027
    const r = parseHeritageFestDate("9 Jan • 10:00am", new Date("2026-12-01T00:00:00.000Z"));
    expect(r!.start_time.startsWith("2027-01-09")).toBe(true);
  });

  it("caps generated occurrences at one year forward", () => {
    // A degenerate prose that would otherwise span beyond now+365d.
    const r = parseHeritageFestDate("1 Jan • 10:00am", NOW);
    expect(r).not.toBeNull();
    for (const o of r!.occurrences ?? []) {
      expect(new Date(`${o.date}T00:00:00Z`).getTime()).toBeLessThanOrEqual(
        NOW.getTime() + 366 * 24 * 3600 * 1000,
      );
    }
  });

  it("returns null on unparseable prose", () => {
    expect(parseHeritageFestDate("", NOW)).toBeNull();
    expect(parseHeritageFestDate("To be announced", NOW)).toBeNull();
  });

  it("parses a date RANGE as a (start_time, end_time) pair", () => {
    // Audit 2026-06-22 P4e behaviour change — ranges no longer bail; they
    // resolve natively so the SKIP_DEEPSEEK=1 audit path covers them and the
    // prod path saves a DeepSeek round-trip per range row.
    const r = parseHeritageFestDate("24 Apr - 24 May • 10:00am", NOW);
    expect(r).not.toBeNull();
    expect(r!.is_recurring).toBe(false);
    expect(r!.start_time).toBe(new Date("2026-04-24T10:00:00+08:00").toISOString());
    expect(r!.end_time).toBe(new Date("2026-05-24T23:59:00+08:00").toISOString());

    // En-dash variant still works.
    const r2 = parseHeritageFestDate("24 Apr – 24 May • 10:00am", NOW);
    expect(r2).not.toBeNull();
    expect(r2!.start_time).toBe(new Date("2026-04-24T10:00:00+08:00").toISOString());
  });

  it("bails on a comma list with a leading day-range", () => {
    // "15 - 16, 23, 30 May" — the "15 - 16" sub-range is ambiguous; we bail
    // rather than guess, so ranges anywhere in the prose return null.
    expect(parseHeritageFestDate("15 - 16, 23, 30 May • 06:15pm", NOW)).toBeNull();
  });
});

describe("looksLikeHeritagePlaceholder", () => {
  it("flags the 0001-01-01 sentinel", () => {
    expect(looksLikeHeritagePlaceholder("0001-01-01")).toBe(true);
    expect(looksLikeHeritagePlaceholder("0001-01-01T00:00:00Z")).toBe(true);
  });

  it("flags >= 2099 placeholders", () => {
    expect(looksLikeHeritagePlaceholder("2099-12-31")).toBe(true);
    expect(looksLikeHeritagePlaceholder("2099-12-31T00:00:00Z")).toBe(true);
    expect(looksLikeHeritagePlaceholder("3000-01-01T00:00:00Z")).toBe(true);
  });

  it("accepts real dates", () => {
    expect(looksLikeHeritagePlaceholder("2026-05-09")).toBe(false);
    expect(looksLikeHeritagePlaceholder("2026-06-21T00:00:00Z")).toBe(false);
  });

  it("flags null / empty / unparseable", () => {
    expect(looksLikeHeritagePlaceholder(null)).toBe(true);
    expect(looksLikeHeritagePlaceholder(undefined)).toBe(true);
    expect(looksLikeHeritagePlaceholder("")).toBe(true);
    expect(looksLikeHeritagePlaceholder("not-a-date")).toBe(true);
  });
});
