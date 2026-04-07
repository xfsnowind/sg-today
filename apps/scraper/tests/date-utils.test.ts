import { describe, it, expect } from "vitest";
import {
  MONTH_MAP,
  parseDayMonthYear,
  parseTimeToHHMM,
  parseTimeRange,
} from "../src/lib/date-utils.js";

describe("MONTH_MAP", () => {
  it("maps jan to 0 and dec to 11", () => {
    expect(MONTH_MAP.jan).toBe(0);
    expect(MONTH_MAP.dec).toBe(11);
  });

  it("has all 12 months", () => {
    expect(Object.keys(MONTH_MAP)).toHaveLength(12);
  });
});

describe("parseDayMonthYear", () => {
  it("parses '5 Apr 2026'", () => {
    expect(parseDayMonthYear("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
  });

  it("parses 'Wed, 30 Nov 2022'", () => {
    expect(parseDayMonthYear("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
  });

  it("strips day-of-week prefix", () => {
    expect(parseDayMonthYear("Sat, 1 Mar 2026")).toBe("2026-03-01T00:00:00.000Z");
  });

  it("returns null for empty string", () => {
    expect(parseDayMonthYear("")).toBeNull();
  });

  it("returns null for invalid month", () => {
    expect(parseDayMonthYear("5 Xyz 2026")).toBeNull();
  });
});

describe("parseTimeToHHMM", () => {
  it("parses '2pm'", () => {
    expect(parseTimeToHHMM("2pm")).toBe("14:00");
  });
  it("parses '10.30AM'", () => {
    expect(parseTimeToHHMM("10.30AM")).toBe("10:30");
  });
  it("parses '7:30pm'", () => {
    expect(parseTimeToHHMM("7:30pm")).toBe("19:30");
  });
  it("parses '12pm' (noon)", () => {
    expect(parseTimeToHHMM("12pm")).toBe("12:00");
  });
  it("parses '12am' (midnight)", () => {
    expect(parseTimeToHHMM("12am")).toBe("00:00");
  });
  it("returns null for no time", () => {
    expect(parseTimeToHHMM("hello")).toBeNull();
  });
});

describe("parseTimeRange", () => {
  it("parses '8PM to 10.30PM'", () => {
    expect(parseTimeRange("8PM to 10.30PM")).toEqual({ start: "20:00", end: "22:30" });
  });
  it("parses '11AM - 6PM'", () => {
    expect(parseTimeRange("11AM - 6PM")).toEqual({ start: "11:00", end: "18:00" });
  });
  it("returns null for single time", () => {
    expect(parseTimeRange("8PM")).toBeNull();
  });
  it("returns null for same start and end", () => {
    expect(parseTimeRange("8PM to 8PM")).toBeNull();
  });
});
