import { describe, it, expect, vi } from "vitest";
import { parseMandaiDateLabels } from "../../../src/lib/handlers/mandai.js";

describe("parseMandaiDateLabels", () => {
  it("parses a single date '3 May 2026' (Leopard Keeper Talk)", () => {
    const result = parseMandaiDateLabels(["3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z");
    expect(result!.end_time).toBeNull();
    expect(result!.is_recurring).toBe(false);
    expect(result!.raw_date_text).toBe("3 May 2026");
  });

  it.each([
    ["Jan", "January"],
    ["Feb", "February"],
    ["Mar", "March"],
    ["Apr", "April"],
    ["May"],
    ["Jun", "June"],
    ["Jul", "July"],
    ["Aug", "August"],
    ["Sep", "Sept", "September"],
    ["Oct", "October"],
    ["Nov", "November"],
    ["Dec", "December"],
  ])("reads the month in every spelling of %s", (...names) => {
    const day = new Date(`2 ${names[0]} 2026 UTC`).toISOString().slice(0, 7);
    for (const name of names) {
      const result = parseMandaiDateLabels([`2 ${name} 2026`]);
      expect(result?.start_time, name).toBe(`${day}-01T16:00:00.000Z`);
    }
  });

  it("does not take the first letters of a word for a month", () => {
    expect(parseMandaiDateLabels(["2 Marina 2026"])).toBeNull();
  });

  it("merges timeLabels into start_time for single dates", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["4:15pm"]);
    expect(result!.start_time).toBe("2026-05-03T08:15:00.000Z");
  });

  it("accepts AM times", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["10:30am"]);
    expect(result!.start_time).toBe("2026-05-03T02:30:00.000Z");
  });

  it("ignores empty timeLabels", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], []);
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z");
  });

  it("parses a hyphen-separated range with both years '3 April - 3 May 2026' (Capy Celebration)", () => {
    const result = parseMandaiDateLabels(["3 April - 3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-04-02T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-02T16:00:00.000Z");
    // Continuous campaigns are not periodic; web Q1 surfaces them via [start, end] overlap.
    expect(result!.is_recurring).toBe(false);
    expect(result!.raw_date_text).toBe("3 April - 3 May 2026");
  });

  it("parses an em-dash range with no left-side year '2 – 31 May 2026' (Save Our Songbirds)", () => {
    const result = parseMandaiDateLabels(["2 – 31 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-30T16:00:00.000Z");
    expect(result!.is_recurring).toBe(false);
  });

  it("parses an em-dash range with left-side year '1 Apr – 31 Jul 2026' (Pango-pup)", () => {
    const result = parseMandaiDateLabels(["1 Apr – 31 Jul 2026"]);
    expect(result!.start_time).toBe("2026-03-31T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-07-30T16:00:00.000Z");
    expect(result!.is_recurring).toBe(false);
  });

  it("parses '&' separated discrete dates '20 Jun & 4 Jul 2026' (PLUME) — REGRESSION: year is 2026, not 2004", () => {
    const result = parseMandaiDateLabels(["20 Jun & 4 Jul 2026"]);
    expect(result).not.toBeNull();
    expect(new Date(result!.start_time).getUTCFullYear()).toBe(2026);
    expect(result!.start_time).toBe("2026-06-19T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-07-03T16:00:00.000Z");
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([{ date: "2026-06-20" }, { date: "2026-07-04" }]);
  });

  it("parses '2 – 3 & 9 – 10 May 2026' as 4 occurrences (Songbird Discovery Booth)", () => {
    const result = parseMandaiDateLabels(["2 – 3 & 9 – 10 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([
      { date: "2026-05-02" },
      { date: "2026-05-03" },
      { date: "2026-05-09" },
      { date: "2026-05-10" },
    ]);
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-09T16:00:00.000Z");
  });

  it("returns null for undefined input", () => {
    expect(parseMandaiDateLabels(undefined)).toBeNull();
  });

  it("returns null for empty array", () => {
    expect(parseMandaiDateLabels([])).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseMandaiDateLabels([""])).toBeNull();
  });

  it("returns null for unparseable strings", () => {
    expect(parseMandaiDateLabels(["???"])).toBeNull();
    expect(parseMandaiDateLabels(["TBA"])).toBeNull();
    expect(parseMandaiDateLabels(["20 Jun &"])).toBeNull();
  });

  it("produces identical output across TZ=UTC and TZ=Asia/Singapore environments", () => {
    const inputs: (string | string[])[] = [
      ["3 May 2026"],
      ["3 April - 3 May 2026"],
      ["20 Jun & 4 Jul 2026"],
    ];

    const originalTZ = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const utcResults = inputs.map((d) => parseMandaiDateLabels(d));
      process.env.TZ = "Asia/Singapore";
      const sgtResults = inputs.map((d) => parseMandaiDateLabels(d));
      expect(JSON.stringify(utcResults)).toBe(JSON.stringify(sgtResults));
    } finally {
      process.env.TZ = originalTZ;
    }
  });

  it("rolls a day past the end of its month into the next month", () => {
    expect(parseMandaiDateLabels(["31 Apr 2026"], ["7:30 PM"])?.start_time).toBe(
      "2026-05-01T11:30:00.000Z",
    );
    expect(parseMandaiDateLabels(["30 – 31 Apr 2026"])).toMatchObject({
      start_time: "2026-04-29T16:00:00.000Z",
      end_time: "2026-04-30T16:00:00.000Z",
    });
  });

  it("'Daily' starts on the SGT day, which changes at 16:00 UTC", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-31T15:59:59Z"));
      expect(parseMandaiDateLabels("Daily")?.start_time).toBe("2026-12-30T16:00:00.000Z");
      vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
      const newYear = parseMandaiDateLabels("Daily");
      expect(newYear?.start_time).toBe("2026-12-31T16:00:00.000Z");
      expect(newYear?.occurrences?.[0]).toEqual({ date: "2027-01-01" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("parses 'Daily' as today 00:00 SGT, recurring, no end_time, with 30 forward occurrences", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T03:30:00Z"));
    try {
      const result = parseMandaiDateLabels(["Daily"]);
      expect(result).not.toBeNull();
      expect(result!.start_time).toBe("2026-04-30T16:00:00.000Z");
      expect(result!.end_time).toBeNull();
      expect(result!.is_recurring).toBe(true);
      expect(result!.raw_date_text).toBe("Daily");
      // Web Q2 reads event_occurrences for is_recurring events, so Daily must
      // emit forward occurrences or it disappears from every date filter.
      expect(result!.occurrences).toHaveLength(30);
      expect(result!.occurrences![0]).toEqual({ date: "2026-05-01" });
      expect(result!.occurrences![29]).toEqual({ date: "2026-05-30" });
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * 2026-08 label forms introduced by Mandai's AEM `directorylisting` template.
 *
 * These arrived with the server-rendered card markup (see
 * `tests/sources/mandai-html-cards.test.ts`). Both were returning null, so the
 * card was dropped even after the listing itself parsed again.
 *
 * ADDITIVE only: a normalisation step runs BEFORE the existing branches, so
 * every form already handled takes exactly the same path it did before. The
 * "must stay null" cases at the end guard against the normaliser becoming a
 * permissive catch-all — the failure mode CLAUDE.md warns about for this file.
 */
describe("parseMandaiDateLabels — 2026-08 AEM label forms", () => {
  it("strips a parenthetical cadence suffix from a range: '(Daily)'", () => {
    const result = parseMandaiDateLabels(["6 Jun – 28 Aug 2026 (Daily)"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-06-05T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-08-27T16:00:00.000Z");
    // raw_date_text keeps the ORIGINAL label, cadence note included, so the
    // rule layer and any later audit still see what the page actually said.
    expect(result!.raw_date_text).toBe("6 Jun – 28 Aug 2026 (Daily)");
  });

  it("strips a weekday-cadence suffix: '(Every Sat & Sun, Public Holidays)'", () => {
    // The '&' inside the parentheses must NOT reach expandAmpersand — that
    // would try to read "Sun, Public Holidays" as a date segment.
    const result = parseMandaiDateLabels([
      "6 Jun – 30 Aug 2026 (Every Sat & Sun, Public Holidays)",
    ]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-06-05T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-08-29T16:00:00.000Z");
  });

  it("expands a comma+ampersand discrete list: '31 Jul, 1, 14 & 15 Aug 2026'", () => {
    const result = parseMandaiDateLabels(["31 Jul, 1, 14 & 15 Aug  2026"]);
    expect(result).not.toBeNull();
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences!.map((o) => o.date)).toEqual([
      "2026-07-31",
      "2026-08-01",
      "2026-08-14",
      "2026-08-15",
    ]);
    // Range spans the earliest → latest listed day.
    expect(result!.start_time).toBe("2026-07-30T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-08-14T16:00:00.000Z");
  });

  it("still returns null for unparseable labels (normaliser is not a catch-all)", () => {
    // Regression guard: these were null before the normaliser and must stay
    // null after it. A parenthetical alone carries no date.
    expect(parseMandaiDateLabels(["(Daily)"])).toBeNull();
    expect(parseMandaiDateLabels(["Every Sat & Sun"])).toBeNull();
    expect(parseMandaiDateLabels(["TBA (Daily)"])).toBeNull();
    expect(parseMandaiDateLabels([", , & 2026"])).toBeNull();
  });
});
