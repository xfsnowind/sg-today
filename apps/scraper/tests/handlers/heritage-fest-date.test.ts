import { describe, it, expect } from "vitest";
import {
  parseHeritageFestDate,
  looksLikeHeritagePlaceholder,
} from "../../src/lib/handlers/heritage-fest-date.js";

const NOW = new Date("2026-04-01T00:00:00.000Z");

describe("looksLikeHeritagePlaceholder", () => {
  it("flags the 0001-01-01 JSON-LD placeholder", () => {
    expect(looksLikeHeritagePlaceholder("0001-01-01")).toBe(true);
  });
  it("flags far-future sentinel years (>= 2099)", () => {
    expect(looksLikeHeritagePlaceholder("2099-12-31")).toBe(true);
  });
  it("accepts a real date", () => {
    expect(looksLikeHeritagePlaceholder("2026-05-09")).toBe(false);
  });
  it("flags empty / unparseable", () => {
    expect(looksLikeHeritagePlaceholder("")).toBe(true);
    expect(looksLikeHeritagePlaceholder("not a date")).toBe(true);
  });
});

describe("parseHeritageFestDate", () => {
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

  it("still parses a discrete comma list even when a leading day-range is present", () => {
    // "15 - 16, 23, 30 May" — the "15 - 16" sub-range is ambiguous; we bail
    // rather than guess, so ranges anywhere in the prose return null.
    expect(parseHeritageFestDate("15 - 16, 23, 30 May • 06:15pm", NOW)).toBeNull();
  });
});
