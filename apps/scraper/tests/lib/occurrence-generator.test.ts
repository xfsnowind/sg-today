import { afterEach, describe, it, expect, vi } from "vitest";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
  sessionEndIso,
  type OccurrenceInput,
} from "../../src/lib/occurrences/occurrence-generator.js";

describe("generateOccurrences", () => {
  afterEach(() => vi.useRealTimers());

  it("generates weekly Friday occurrences excluding Labour Day", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-10",
      endDate: "2026-05-08",
      weekdays: [5],
      excludeDates: ["2026-05-01"],
      startTime: "19:00",
      endTime: "20:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ date: "2026-04-10", start_time: "19:00", end_time: "20:00" });
    expect(result[1]).toEqual({ date: "2026-04-17", start_time: "19:00", end_time: "20:00" });
    expect(result[2]).toEqual({ date: "2026-04-24", start_time: "19:00", end_time: "20:00" });
    expect(result[3]).toEqual({ date: "2026-05-08", start_time: "19:00", end_time: "20:00" });
    expect(result.map((o) => o.date)).not.toContain("2026-05-01");
  });

  it("generates 2nd and 4th Saturday occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-01-01",
      endDate: "2026-06-30",
      nthWeekday: { n: [2, 4], weekday: 6 },
      startTime: "07:30",
      endTime: "08:30",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(12);
    expect(result[0].date).toBe("2026-01-10");
    expect(result[1].date).toBe("2026-01-24");
    expect(result[11].date).toBe("2026-06-27");
  });

  it("generates last Friday of each month", () => {
    const input: OccurrenceInput = {
      startDate: "2026-03-01",
      endDate: "2026-04-30",
      nthWeekday: { n: [-1], weekday: 5 },
      startTime: "10:00",
      endTime: "12:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ date: "2026-03-27", start_time: "10:00", end_time: "12:00" });
    expect(result[1]).toEqual({ date: "2026-04-24", start_time: "10:00", end_time: "12:00" });
  });

  it("generates Tue+Fri occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-05",
      endDate: "2026-05-22",
      weekdays: [2, 5],
      startTime: "12:30",
      endTime: "13:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(6);
    expect(result[0].date).toBe("2026-05-05");
    expect(result[5].date).toBe("2026-05-22");
  });

  it("generates weekend-only occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-18",
      endDate: "2026-05-18",
      weekdays: [0, 6],
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(10);
    for (const occ of result) {
      const day = new Date(occ.date + "T00:00:00Z").getUTCDay();
      expect([0, 6]).toContain(day);
    }
  });

  it("generates occurrences with time overrides", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-22",
      endDate: "2026-05-24",
      weekdays: [5, 6, 0],
      timeOverrides: {
        "2026-05-24": { start: "09:00", end: "18:00" },
      },
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ date: "2026-05-22", start_time: null, end_time: null });
    expect(result[1]).toEqual({ date: "2026-05-23", start_time: null, end_time: null });
    expect(result[2]).toEqual({ date: "2026-05-24", start_time: "09:00", end_time: "18:00" });
  });

  it("generates occurrences with all time overrides", () => {
    const input: OccurrenceInput = {
      startDate: "2026-07-03",
      endDate: "2026-07-05",
      weekdays: [5, 0],
      timeOverrides: {
        "2026-07-03": { start: "19:30", end: "22:00" },
        "2026-07-05": { start: "15:00", end: "18:00" },
      },
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ date: "2026-07-03", start_time: "19:30", end_time: "22:00" });
    expect(result[1]).toEqual({ date: "2026-07-05", start_time: "15:00", end_time: "18:00" });
  });

  it("generates monthly 2nd Friday occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-01",
      endDate: "2026-08-31",
      nthWeekday: { n: [2], weekday: 5 },
      startTime: "19:00",
      endTime: "21:45",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ date: "2026-05-08", start_time: "19:00", end_time: "21:45" });
    expect(result[1]).toEqual({ date: "2026-06-12", start_time: "19:00", end_time: "21:45" });
    expect(result[2]).toEqual({ date: "2026-07-10", start_time: "19:00", end_time: "21:45" });
    expect(result[3]).toEqual({ date: "2026-08-14", start_time: "19:00", end_time: "21:45" });
  });

  it("generates Wednesday occurrences with excluded dates", () => {
    const input: OccurrenceInput = {
      startDate: "2026-03-18",
      endDate: "2026-06-03",
      weekdays: [3],
      excludeDates: ["2026-03-25", "2026-04-01", "2026-04-08", "2026-05-27"],
      startTime: "10:00",
      endTime: "11:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(8);
    expect(result.map((o) => o.date)).toEqual([
      "2026-03-18",
      "2026-04-15",
      "2026-04-22",
      "2026-04-29",
      "2026-05-06",
      "2026-05-13",
      "2026-05-20",
      "2026-06-03",
    ]);
  });

  it("returns empty array when no weekdays match range", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-14",
      endDate: "2026-04-15",
      weekdays: [6],
    };
    expect(generateOccurrences(input)).toHaveLength(0);
  });

  it("generates from explicit dates list", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-10",
      endDate: "2026-04-24",
      explicitDates: [
        { date: "2026-04-10", start: "16:00", end: "17:30" },
        { date: "2026-04-19", start: "16:00", end: "17:30" },
        { date: "2026-04-22", start: "16:00", end: "17:30" },
      ],
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ date: "2026-04-10", start_time: "16:00", end_time: "17:30" });
  });

  it("caps a far-future daily range at ~12 months (mis-parsed end_time guard)", () => {
    // The capped window starts today once the run has begun, so pin today to
    // the run's first day.
    vi.useFakeTimers({ now: new Date("2026-01-01T04:00:00Z"), toFake: ["Date"] });
    // A 2099 sentinel end_time would otherwise generate ~27,000 rows.
    const input: OccurrenceInput = {
      startDate: "2026-01-01",
      endDate: "2099-01-01",
      weekdays: [0, 1, 2, 3, 4, 5, 6], // daily
    };
    const result = generateOccurrences(input);
    // start + 366 days inclusive → 367 daily rows, never tens of thousands.
    expect(result.length).toBeLessThanOrEqual(367);
    expect(result[0].date).toBe("2026-01-01");
    expect(result[result.length - 1].date <= "2027-01-02").toBe(true);
  });

  it("caps explicitDates spanning a far-future endDate (H4: cap is an invariant, not a branch special-case)", () => {
    // Regression for the gbtb explicitDates path: previously the explicitDates
    // branch returned BEFORE the MAX_SPAN_DAYS clamp, so a mis-parsed 2099
    // endDate expanded into tens of thousands of rows. The cap must apply here too.
    const explicitDates: { date: string; start: string; end?: string }[] = [];
    const cursor = new Date("2026-01-01T00:00:00Z");
    const endD = new Date("2099-01-01T00:00:00Z");
    while (cursor <= endD) {
      const d = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}-${String(cursor.getUTCDate()).padStart(2, "0")}`;
      explicitDates.push({ date: d, start: "10:00", end: "18:00" });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    const input: OccurrenceInput = {
      startDate: "2026-01-01",
      endDate: "2099-01-01",
      explicitDates,
    };
    const result = generateOccurrences(input);
    expect(result.length).toBeLessThanOrEqual(367);
    expect(result[0]).toEqual({ date: "2026-01-01", start_time: "10:00", end_time: "18:00" });
    expect(result[result.length - 1].date <= "2027-01-02").toBe(true);
  });

  // #336: a week whose days have their own times, or several a day.
  it("generates every slot of a week, each with its own time", () => {
    const result = generateOccurrences({
      startDate: "2026-12-25",
      endDate: "2026-12-29",
      weekdays: [2, 6],
      startTime: "19:00",
      endTime: "22:00",
      excludeDates: ["2026-12-27"],
      slots: [
        { weekday: 0, start_time: "10:00", end_time: "13:00" },
        { weekday: 2, start_time: "19:00", end_time: "22:00" },
        { weekday: 6, start_time: "10:00", end_time: "13:00" },
        { weekday: 6, start_time: "13:00", end_time: null },
      ],
    });
    expect(result).toEqual([
      { date: "2026-12-26", start_time: "10:00", end_time: "13:00" },
      { date: "2026-12-26", start_time: "13:00", end_time: null },
      { date: "2026-12-29", start_time: "19:00", end_time: "22:00" },
    ]);
  });

  it("keeps a slot with ordinals to those weeks of the month", () => {
    const result = generateOccurrences({
      startDate: "2027-01-01",
      endDate: "2027-02-28",
      slots: [{ weekday: 4, nth: [1, 3], start_time: "13:30", end_time: null }],
    });
    expect(result.map((o) => o.date)).toEqual([
      "2027-01-07",
      "2027-01-21",
      "2027-02-04",
      "2027-02-18",
    ]);
  });

  it("caps slots at ~12 months like every other branch", () => {
    const result = generateOccurrences({
      startDate: "2026-01-01",
      endDate: "2099-01-01",
      slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        start_time: "10:00",
        end_time: null,
      })),
    });
    expect(result.length).toBeLessThanOrEqual(367);
  });

  // PR #475 review: the cap kept the FIRST 366 days, so a run that began over a
  // year ago had no session left to attend, and a recurring event with none
  // ahead is not on the site at all.
  describe("a run longer than the cap", () => {
    const FRI_SAT = [5, 6];
    const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });

    it("keeps every session still ahead (Live at Cool Cats)", () => {
      at("2026-12-22T04:00:00Z");
      const dates = generateOccurrences({
        startDate: "2025-12-04",
        endDate: "2027-01-30",
        weekdays: FRI_SAT,
      }).map((o) => o.date);
      expect(dates.filter((d) => d >= "2026-12-22")).toEqual([
        "2026-12-25",
        "2026-12-26",
        "2027-01-01",
        "2027-01-02",
        "2027-01-08",
        "2027-01-09",
        "2027-01-15",
        "2027-01-16",
        "2027-01-22",
        "2027-01-23",
        "2027-01-29",
        "2027-01-30",
      ]);
      // It moves no further than the cap makes it: 366 days before the end.
      expect(dates[0]).toBe("2026-01-30");
    });

    it("starts today when the run ends more than the cap from now", () => {
      at("2026-12-22T04:00:00Z");
      const dates = generateOccurrences({
        startDate: "2025-06-09",
        endDate: "2030-06-23",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
      }).map((o) => o.date);
      expect(dates).toHaveLength(367);
      expect(dates[0]).toBe("2026-12-22");
    });

    it("starts on its first day when that is still ahead", () => {
      at("2026-12-22T04:00:00Z");
      const dates = generateOccurrences({
        startDate: "2027-02-05",
        endDate: "2029-01-01",
        weekdays: [5],
      }).map((o) => o.date);
      expect(dates[0]).toBe("2027-02-05");
    });

    it("reads today in Singapore", () => {
      at("2026-12-21T17:00:00Z"); // 22 Dec, 01:00 SGT
      const [first] = generateOccurrences({
        startDate: "2025-06-09",
        endDate: "2030-06-23",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
      });
      expect(first.date).toBe("2026-12-22");
    });
  });

  it("does not clamp a normal within-a-year range", () => {
    const input: OccurrenceInput = {
      startDate: "2026-01-05", // Monday
      endDate: "2026-01-26",
      weekdays: [1], // Mondays
    };
    const result = generateOccurrences(input);
    expect(result.map((o) => o.date)).toEqual([
      "2026-01-05",
      "2026-01-12",
      "2026-01-19",
      "2026-01-26",
    ]);
  });
});

describe("extractTimeFromISO", () => {
  it("extracts HH:MM from a +08:00 timestamp", () => {
    expect(extractTimeFromISO("2026-04-21T21:00:00+08:00")).toBe("21:00");
  });

  it("extracts HH:MM from a UTC timestamp (converts to SGT)", () => {
    // 02:00 UTC = 10:00 SGT
    expect(extractTimeFromISO("2026-04-21T02:00:00Z")).toBe("10:00");
  });

  it("returns null for midnight SGT (no meaningful time)", () => {
    // 00:00+08:00 = 16:00 UTC previous day → SGT midnight
    expect(extractTimeFromISO("2026-04-21T00:00:00+08:00")).toBeNull();
    // 16:00 UTC = 00:00 SGT next day
    expect(extractTimeFromISO("2026-04-20T16:00:00Z")).toBeNull();
  });

  it("reads the hours before 08:00 SGT from the UTC day before", () => {
    expect(extractTimeFromISO("2026-04-20T16:01:00Z")).toBe("00:01");
    expect(extractTimeFromISO("2026-04-20T23:59:59.999Z")).toBe("07:59");
    expect(extractTimeFromISO("2026-04-21T00:00:00Z")).toBe("08:00");
  });

  it("returns null for null/undefined input", () => {
    expect(extractTimeFromISO(null)).toBeNull();
    expect(extractTimeFromISO(undefined)).toBeNull();
  });

  it("returns null for invalid date string", () => {
    expect(extractTimeFromISO("not-a-date")).toBeNull();
  });
});

describe("lastSessionDate", () => {
  it("is the day before the end when the last session runs past SGT midnight", () => {
    // Sat 21:00 SGT to Sun 02:00 SGT
    expect(lastSessionDate("2027-01-04T13:00:00.000Z", "2027-01-09T18:00:00.000Z")).toBe(
      "2027-01-09",
    );
  });

  it("is the SGT day of an end before 08:00 SGT that does not cross midnight", () => {
    // 07:00 to 07:30 SGT, and a date-only run at SGT midnight
    expect(lastSessionDate("2027-01-08T23:00:00.000Z", "2027-02-27T23:30:00.000Z")).toBe(
      "2027-02-28",
    );
    expect(lastSessionDate("2027-01-08T16:00:00.000Z", "2027-02-27T16:00:00.000Z")).toBe(
      "2027-02-28",
    );
  });

  it("is the SGT day of an end at 08:00 SGT or later, whatever the start's time of day", () => {
    // 19:00 SGT start with a date-only end stamped at UTC midnight (08:00 SGT)
    expect(lastSessionDate("2027-01-09T19:00:00+08:00", "2027-02-28T00:00:00.000Z")).toBe(
      "2027-02-28",
    );
  });

  it("throws on an end that is not an ISO instant", () => {
    expect(() => lastSessionDate("2027-01-09T19:00:00+08:00", "not a date")).toThrow(RangeError);
  });
});

describe("sessionEndIso", () => {
  it("ends a session on the day it starts", () => {
    // 09:00 to 10:00 SGT on 8 Jan
    expect(sessionEndIso("2027-01-08", "09:00", "10:00")).toBe("2027-01-08T02:00:00.000Z");
  });

  it("ends a session past SGT midnight on the next day", () => {
    // 22:00 SGT on Fri 8 Jan to 02:00 SGT on Sat 9 Jan
    expect(sessionEndIso("2027-01-08", "22:00", "02:00")).toBe("2027-01-08T18:00:00.000Z");
  });

  it("gives an end that lastSessionDate reads back as the day the session starts", () => {
    const sessions = [
      ["2027-01-08T01:00:00.000Z", "09:00", "10:00"],
      ["2027-01-08T14:00:00.000Z", "22:00", "02:00"],
      // An end at 08:00 SGT or later stays on the start day, as lastSessionDate reads it.
      ["2027-01-08T15:00:00.000Z", "23:00", "09:00"],
    ];
    for (const [startIso, start, end] of sessions) {
      expect(lastSessionDate(startIso, sessionEndIso("2027-01-08", start, end))).toBe("2027-01-08");
    }
  });

  it("throws on an end that is not a time of day", () => {
    expect(() => sessionEndIso("2027-01-08", "18:00", "30:00")).toThrow(RangeError);
  });
});
