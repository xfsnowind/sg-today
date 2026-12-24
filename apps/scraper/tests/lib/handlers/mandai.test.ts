import { describe, it, expect, vi, beforeEach } from "vitest";
import { sgtDate } from "../../../src/lib/dates/sgt-time.js";
import { parseMandaiDateLabels } from "../../../src/lib/handlers/mandai.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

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

  it("parses 'Daily' as today 00:00 SGT, recurring, no end_time, with 32 forward occurrences", () => {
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
      expect(result!.occurrences).toHaveLength(32);
      expect(result!.occurrences![0]).toEqual({ date: "2026-05-01" });
      // The date picker of the site goes to today + 30, and until the 03:00 scrape the
      // rows are those of the day before (#709).
      expect(result!.occurrences![30]).toEqual({ date: "2026-05-31" });
      expect(result!.occurrences![31]).toEqual({ date: "2026-06-01" });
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

  // #732: every day took the last year of the label, so the quiet morning of
  // 5 Dec 2026 was stored for 5 Dec 2027.
  it.each([
    ["5 Dec 2026, 9 Jan & 13 Feb 2027", ["2026-12-05", "2027-01-09", "2027-02-13"]],
    ["31 Dec 2026 & 1 Jan 2027", ["2026-12-31", "2027-01-01"]],
    ["31 Dec & 1 Jan 2027", ["2026-12-31", "2027-01-01"]],
    ["30 – 31 Dec & 2 Jan 2027", ["2026-12-30", "2026-12-31", "2027-01-02"]],
    // A day with neither month nor year takes both from the day after it.
    ["5, 12 Dec 2026 & 9 Jan 2027", ["2026-12-05", "2026-12-12", "2027-01-09"]],
    // Out of order, but in one year: the nearer year is the one written.
    ["20 Jun & 9 May 2026", ["2026-05-09", "2026-06-20"]],
  ])("reads the year of each day of a list: %s", (label, days) => {
    const result = parseMandaiDateLabels(label)!;
    expect(result.occurrences!.map((o) => o.date)).toEqual(days);
    expect(sgtDate(result.start_time)).toBe(days[0]);
    expect(sgtDate(result.end_time!)).toBe(days.at(-1));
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

/**
 * #594: a label can name a day the calendar does not have. Such a day used to
 * roll over into the next month ("31 Feb 2027" was 3 Mar) or stay as
 * "2027-02-29" in a session list, which the DATE column refuses together with
 * every other session of the event.
 */
describe("parseMandaiDateLabels: a day that is not on the calendar", () => {
  beforeEach(() => resetStructureWarnings());

  /**
   * What the label gives, as SGT days, and the days the digest names. A label
   * that gives nothing names none here: the scraper names its card (#594).
   */
  function read(label: string) {
    const result = parseMandaiDateLabels([label]);
    return {
      result: result && {
        start: sgtDate(result.start_time),
        end: result.end_time && sgtDate(result.end_time),
        sessions: result.occurrences?.map((o) => o.date),
      },
      named: drainStructureWarnings().map((w) => {
        expect(w).toMatchObject({ source: "mandai", sample: label, kind: "unwritten" });
        return w.detail.replace(" is not on the calendar, so", ":");
      }),
    };
  }

  it.each([["31 Feb 2027"], ["29 Feb 2027"], ["31 Apr 2026"], ["32 Jan 2027"], ["0 May 2026"]])(
    "reads no date from the single day '%s'",
    (label) => {
      expect(read(label)).toEqual({ result: null, named: [] });
    },
  );

  it.each([
    ["28, 29 & 30 Feb 2027", ["2027-02-28"], ["29 Feb 2027", "30 Feb 2027"]],
    ["30 & 31 Apr 2026", ["2026-04-30"], ["31 Apr 2026"]],
    ["29 Feb & 6 Mar 2027", ["2027-03-06"], ["29 Feb 2027"]],
    ["27 – 29 Feb & 6 Mar 2027", ["2027-02-27", "2027-02-28", "2027-03-06"], ["29 Feb 2027"]],
  ])("keeps the real days of the list '%s'", (label, sessions, named) => {
    expect(read(label)).toEqual({
      result: { start: sessions[0], end: sessions.at(-1), sessions },
      named: named.map((day) => `"${day}": no date was read from it`),
    });
  });

  it("reads no date from a list without a real day", () => {
    expect(read("30 & 31 Feb 2027")).toEqual({ result: null, named: [] });
  });

  it.each([["30 Feb – 5 Mar 2027"], ["30 – 31 Feb 2027"], ["0 – 5 May 2026"]])(
    "reads no date from the range '%s', whose first day does not exist",
    (label) => {
      expect(read(label)).toEqual({ result: null, named: [] });
    },
  );

  // With no end, a run of months would be listed on its first day only.
  it.each([
    ["1 Mar – 31 Jun 2026", "2026-03-01", "2026-06-30", "31 Jun 2026"],
    ["1 Feb 2027 – 29 Feb 2027", "2027-02-01", "2027-02-28", "29 Feb 2027"],
    ["2 – 31 Apr 2026", "2026-04-02", "2026-04-30", "31 Apr 2026"],
    ["6 Feb – 30 Feb 2028 (Daily)", "2028-02-06", "2028-02-29", "30 Feb 2028"],
  ])("ends the range '%s' on the last day of that month", (label, start, end, named) => {
    expect(read(label)).toEqual({
      result: { start, end, sessions: undefined },
      named: [`"${named}": the event ends on ${end}`],
    });
  });

  it.each([["1 Mar – 45 Jun 2026"], ["1 Mar – 0 Jun 2026"]])(
    "reads no date from the range '%s', whose last day no month has",
    (label) => {
      expect(read(label)).toEqual({ result: null, named: [] });
    },
  );

  it("reads 29 Feb of a leap year in every shape, and names nothing", () => {
    expect(read("29 Feb 2028").result?.start).toBe("2028-02-29");
    expect(read("1 – 29 Feb 2028").result?.end).toBe("2028-02-29");
    expect(read("28 & 29 Feb 2028")).toEqual({
      result: { start: "2028-02-28", end: "2028-02-29", sessions: ["2028-02-28", "2028-02-29"] },
      named: [],
    });
  });
});

/** #599: the first day took the year of the last, almost a year after the range had ended. */
describe("parseMandaiDateLabels: a range whose first day has no year", () => {
  const range = (label: string) => {
    const result = parseMandaiDateLabels([label]);
    return result && [sgtDate(result.start_time), sgtDate(result.end_time!)];
  };

  it.each([
    ["28 Dec – 3 Jan 2027", "2026-12-28", "2027-01-03"],
    ["1 November - 28 February 2027 (Daily)", "2026-11-01", "2027-02-28"],
    ["10 Jan – 3 Jan 2027", "2026-01-10", "2027-01-03"],
    // 2029 has no 29 Feb, and the range does not start in 2029.
    ["29 Feb – 3 Jan 2029", "2028-02-29", "2029-01-03"],
    // It ends on 30 Apr, so it starts the year before.
    ["1 May – 31 Apr 2027", "2026-05-01", "2027-04-30"],
  ])("starts '%s' in the year before", (label, start, end) => {
    expect(range(label)).toEqual([start, end]);
  });

  it.each([
    ["1 Mar – 31 May 2027", "2027-03-01", "2027-05-31"],
    ["3 Jan – 3 Jan 2027", "2027-01-03", "2027-01-03"],
    ["28 Dec 2026 – 3 Jan 2027", "2026-12-28", "2027-01-03"],
    // The label has both years, so nothing is left to work out.
    ["28 Dec 2027 – 3 Jan 2027", "2027-12-28", "2027-01-03"],
  ])("keeps the years of '%s'", (label, start, end) => {
    expect(range(label)).toEqual([start, end]);
  });

  it("reads no date when neither year has the first day", () => {
    expect(range("29 Feb – 3 Jan 2028")).toBeNull();
  });
});
