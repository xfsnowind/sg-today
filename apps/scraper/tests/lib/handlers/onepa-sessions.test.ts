import { describe, it, expect } from "vitest";
import {
  extractOnepaSessions,
  parseSessionDate,
  parseSessionTime,
  parseExplicitDateList,
  parseWeekdayRange,
  parseDailyRange,
  expandWeekdayOccurrences,
  expandDailyOccurrences,
} from "../../../src/lib/handlers/onepa-sessions.js";

describe("onepa-sessions handler", () => {
  describe("extractOnepaSessions", () => {
    it("extracts sessions from object form (single session)", () => {
      const html =
        '...},"sessions":{"$id":"15","day":null,"startDate":null,"date":"02 Apr 2026 - 25 Jun 2026","time":"7:30 PM - 8:30 PM"},"venue":{...';
      const result = extractOnepaSessions(html);
      expect(result.sessions).toHaveLength(1);
      expect(result.sessions[0].dateText).toBe("02 Apr 2026 - 25 Jun 2026");
      expect(result.sessions[0].timeText).toBe("7:30 PM - 8:30 PM");
    });

    it("extracts sessions from array form (multiple sessions)", () => {
      const html =
        '..."sessions":[{"date":"09 May 2026","time":"2:00 PM - 3:00 PM"},{"date":"16 May 2026","time":"2:00 PM - 3:00 PM"}],"venue":...';
      const result = extractOnepaSessions(html);
      expect(result.sessions).toHaveLength(2);
      expect(result.sessions[0]).toEqual({
        dateText: "09 May 2026",
        timeText: "2:00 PM - 3:00 PM",
      });
      expect(result.sessions[1].dateText).toBe("16 May 2026");
    });

    it("returns empty list when no sessions key present", () => {
      const result = extractOnepaSessions("<html>no json here</html>");
      expect(result.sessions).toEqual([]);
      expect(result.description).toBeNull();
    });

    it("extracts description and decodes escapes", () => {
      const html =
        '...},"description":"DATE: 9, 16, 23 May; 6 June 2026 (Saturday)\\u003cbr \\/\\u003eTIME: 2 - 3pm","type":"Event"...';
      const result = extractOnepaSessions(html);
      expect(result.description).toContain("DATE: 9, 16, 23 May");
    });
  });

  describe("parseSessionDate", () => {
    it("parses single date", () => {
      expect(parseSessionDate("17 Apr 2026")).toEqual({
        startDate: "2026-04-17",
        endDate: "2026-04-17",
      });
    });

    it("parses date range", () => {
      expect(parseSessionDate("02 Apr 2026 - 25 Jun 2026")).toEqual({
        startDate: "2026-04-02",
        endDate: "2026-06-25",
      });
    });

    it("handles en-dash and em-dash", () => {
      expect(parseSessionDate("02 Apr 2026 – 25 Jun 2026")).toEqual({
        startDate: "2026-04-02",
        endDate: "2026-06-25",
      });
      expect(parseSessionDate("02 Apr 2026 — 25 Jun 2026")).toEqual({
        startDate: "2026-04-02",
        endDate: "2026-06-25",
      });
    });

    it("returns null for unparseable strings", () => {
      expect(parseSessionDate("Daily")).toBeNull();
      expect(parseSessionDate("")).toBeNull();
    });
  });

  describe("parseSessionTime", () => {
    it("parses range with both ends", () => {
      expect(parseSessionTime("7:30 PM - 8:30 PM")).toEqual({ start: "19:30", end: "20:30" });
    });

    it("parses single time without end", () => {
      expect(parseSessionTime("10 AM")).toEqual({ start: "10:00", end: null });
    });

    it("returns null for empty/undefined", () => {
      expect(parseSessionTime(undefined)).toBeNull();
      expect(parseSessionTime("")).toBeNull();
    });
  });

  describe("parseExplicitDateList", () => {
    it("parses '9, 16, 23 May; 6 Jun 2026' with TIME line", () => {
      const result = parseExplicitDateList(
        "DATE: 9, 16, 23 May; 6 Jun 2026 (Saturday)<br />TIME: 2 - 3pm",
      );
      expect(result).not.toBeNull();
      expect(result!.dates).toEqual(["2026-05-09", "2026-05-16", "2026-05-23", "2026-06-06"]);
      expect(result!.start).toBe("14:00");
      expect(result!.end).toBe("15:00");
    });

    it("parses '9, 16, 23 May & 6 Jun 2026' (& separator)", () => {
      const result = parseExplicitDateList("9, 16, 23 May & 6 Jun 2026 | 2pm - 3pm");
      expect(result).not.toBeNull();
      expect(result!.dates).toEqual(["2026-05-09", "2026-05-16", "2026-05-23", "2026-06-06"]);
    });

    it("parses time with single AM/PM only", () => {
      const result = parseExplicitDateList("9, 16 May 2026, 2pm");
      expect(result).not.toBeNull();
      expect(result!.dates).toEqual(["2026-05-09", "2026-05-16"]);
      expect(result!.start).toBe("14:00");
      expect(result!.end).toBeNull();
    });

    it("returns null for single date (not a list)", () => {
      expect(parseExplicitDateList("15 Apr 2026 2pm")).toBeNull();
    });

    it("returns null when no dates found", () => {
      expect(parseExplicitDateList("Some random text")).toBeNull();
    });
  });

  describe("parseWeekdayRange", () => {
    it("parses 'Every Wednesday from 1 May 2026 to 31 Aug 2026'", () => {
      const result = parseWeekdayRange(
        "Every Wednesday from 1 May 2026 to 31 Aug 2026 | 7:30 PM - 8:30 PM",
      );
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([3]);
      expect(result!.startDate).toBe("2026-05-01");
      expect(result!.endDate).toBe("2026-08-31");
      expect(result!.start).toBe("19:30");
      expect(result!.end).toBe("20:30");
      expect(result!.excludeDates).toEqual([]);
    });

    it("parses with exclusions", () => {
      const result = parseWeekdayRange(
        "Every Wednesday from 1 May to 31 Aug 2026, excluding 1 May 2026 (Labour Day)",
      );
      expect(result).not.toBeNull();
      expect(result!.excludeDates).toEqual(["2026-05-01"]);
    });

    it("parses multi-weekday: 'every Mon and Wed, May to August 2026'", () => {
      const result = parseWeekdayRange("every Mon and Wed, May to August 2026 | 7:30 PM - 8:30 PM");
      expect(result).not.toBeNull();
      expect(result!.weekdays.sort()).toEqual([1, 3]);
      expect(result!.startDate).toBe("2026-05-01");
      expect(result!.endDate).toBe("2026-08-31");
    });

    it("parses 'every Saturday and Sunday, January to December 2026'", () => {
      const result = parseWeekdayRange("every Saturday and Sunday, January to December 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays.sort()).toEqual([0, 6]);
    });

    // "Every Tues, Thurs and Sunday" is how some organisers write it (#668).
    it.each([
      ["Every Tues and Thurs from 1 Oct to 31 Dec 2026", [2, 4]],
      ["Every Thur, October to December 2026", [4]],
      ["Every Wed to Thur, October to December 2026", [3, 4]],
      ["Every Thu, October to December 2026", [4]],
      ["Every Thursday, October to December 2026", [4]],
      ["Every Thursdays, October to December 2026", [4]],
    ])("reads every short form of Thursday: %s", (text, weekdays) => {
      expect(parseWeekdayRange(text)).toMatchObject({ weekdays });
    });

    it("returns null when no recurring grammar found", () => {
      expect(parseWeekdayRange("just some random prose")).toBeNull();
    });

    it("returns null when 'every X' lacks a date range", () => {
      expect(parseWeekdayRange("every Wednesday morning")).toBeNull();
    });
  });

  describe("parseDailyRange", () => {
    it("parses 'Daily from 1 Jan to 31 Dec 2026'", () => {
      const result = parseDailyRange("Daily from 1 Jan to 31 Dec 2026 | 9 AM - 5 PM");
      expect(result).not.toBeNull();
      expect(result!.startDate).toBe("2026-01-01");
      expect(result!.endDate).toBe("2026-12-31");
      expect(result!.start).toBe("09:00");
      expect(result!.end).toBe("17:00");
    });

    it("parses 'Every day, March to May 2026'", () => {
      const result = parseDailyRange("Every day, March to May 2026");
      expect(result).not.toBeNull();
      expect(result!.startDate).toBe("2026-03-01");
      expect(result!.endDate).toBe("2026-05-31");
    });

    it("returns null for non-daily text", () => {
      expect(parseDailyRange("Every Friday, May 2026")).toBeNull();
    });
  });

  describe("expandWeekdayOccurrences", () => {
    it("expands Wednesdays in May 2026 (5 weeks)", () => {
      const occs = expandWeekdayOccurrences({
        weekdays: [3],
        startDate: "2026-05-01",
        endDate: "2026-05-31",
        start: "19:30",
        end: "20:30",
        excludeDates: [],
      });
      expect(occs.length).toBe(4);
      expect(occs[0]).toEqual({ date: "2026-05-06", start_time: "19:30", end_time: "20:30" });
    });

    it("respects excludeDates", () => {
      const occs = expandWeekdayOccurrences({
        weekdays: [3],
        startDate: "2026-05-01",
        endDate: "2026-05-31",
        start: "19:30",
        end: "20:30",
        excludeDates: ["2026-05-06"],
      });
      expect(occs.length).toBe(3);
      expect(occs.find((o) => o.date === "2026-05-06")).toBeUndefined();
    });
  });

  describe("expandDailyOccurrences", () => {
    it("expands every day in a month", () => {
      const occs = expandDailyOccurrences({
        startDate: "2026-05-01",
        endDate: "2026-05-31",
        start: null,
        end: null,
        excludeDates: [],
      });
      expect(occs.length).toBe(31);
      expect(occs[0].date).toBe("2026-05-01");
      expect(occs[30].date).toBe("2026-05-31");
    });

    it("respects excludeDates", () => {
      const occs = expandDailyOccurrences({
        startDate: "2026-05-01",
        endDate: "2026-05-03",
        start: null,
        end: null,
        excludeDates: ["2026-05-02"],
      });
      expect(occs.length).toBe(2);
      expect(occs.map((o) => o.date)).toEqual(["2026-05-01", "2026-05-03"]);
    });
  });
});
