import { describe, it, expect, vi } from "vitest";

// Mock modules that require Supabase connection
vi.mock("../../../src/lib/upsert.js", () => ({ upsertEvents: vi.fn() }));
vi.mock("../../../src/lib/supabase.js", () => ({ supabase: {} }));

import { parseTimeToHHMM, parseTimeRange } from "../../../src/lib/date-utils.js";
import {
  parseRecurringSchedule,
  parseMultiSessionNotes,
} from "../../../src/lib/schedule-parser.js";
import { parseSisticDate, parseDateField } from "../../../src/lib/handlers/sistic.js";

describe("parseSisticDate", () => {
  it("parses 'Wed, 30 Nov 2022'", () => {
    expect(parseSisticDate("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
  });

  it("parses '5 Apr 2026' (no day name)", () => {
    expect(parseSisticDate("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
  });

  it("parses '24 Jan 2026'", () => {
    expect(parseSisticDate("24 Jan 2026")).toBe("2026-01-24T00:00:00.000Z");
  });

  it("returns null for empty string", () => {
    expect(parseSisticDate("")).toBeNull();
  });

  it("returns null for invalid month", () => {
    expect(parseSisticDate("5 Xyz 2026")).toBeNull();
  });

  it("strips day prefix", () => {
    expect(parseSisticDate("Sat, 1 Mar 2026")).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("parseDateField", () => {
  it("parses single date from event_date", () => {
    const [start, end] = parseDateField("Wed, 30 Nov 2022", null, null);
    expect(start).toBe("2022-11-30T00:00:00.000Z");
    expect(end).toBeNull();
  });

  it("parses date range from event_date", () => {
    const [start, end] = parseDateField("Wed, 30 Nov - Fri, 31 Dec 2027", null, null);
    expect(start).toBe("2027-11-30T00:00:00.000Z");
    expect(end).toBe("2027-12-31T00:00:00.000Z");
  });

  it("borrows year from end date when start is missing year", () => {
    const [start, end] = parseDateField("Mon, 22 Dec - Thu, 30 Apr 2026", null, null);
    expect(start).toContain("2025-12-22"); // year before end
    expect(end).toBe("2026-04-30T00:00:00.000Z");
  });

  it("discards end_time if it precedes start_time", () => {
    // Simulate a broken range where end < start
    const [start, end] = parseDateField(null, "31 Dec 2026", "1 Jan 2026");
    expect(start).toBe("2026-12-31T00:00:00.000Z");
    expect(end).toBeNull(); // discarded
  });

  it("falls back to start_date/end_date fields", () => {
    const [start, end] = parseDateField(null, "5 Apr 2026", "30 Jun 2026");
    expect(start).toBe("2026-04-05T00:00:00.000Z");
    expect(end).toBe("2026-06-30T00:00:00.000Z");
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

  it("parses '6.30PM'", () => {
    expect(parseTimeToHHMM("6.30PM")).toBe("18:30");
  });

  it("parses '4.15PM'", () => {
    expect(parseTimeToHHMM("4.15PM")).toBe("16:15");
  });

  it("returns null for no time", () => {
    expect(parseTimeToHHMM("no time here")).toBeNull();
  });

  it("finds first time in text with multiple times", () => {
    expect(parseTimeToHHMM("8PM to 10.30PM")).toBe("20:00");
  });
});

describe("parseTimeRange", () => {
  it("parses '8PM to 10.30PM'", () => {
    expect(parseTimeRange("8PM to 10.30PM")).toEqual({ start: "20:00", end: "22:30" });
  });

  it("parses '11AM - 6PM'", () => {
    expect(parseTimeRange("11AM - 6PM")).toEqual({ start: "11:00", end: "18:00" });
  });

  it("parses '9.00am - 9.00pm'", () => {
    expect(parseTimeRange("9.00am - 9.00pm")).toEqual({ start: "09:00", end: "21:00" });
  });

  it("parses '2pm to 7pm'", () => {
    expect(parseTimeRange("2pm to 7pm")).toEqual({ start: "14:00", end: "19:00" });
  });

  it("returns null for single time", () => {
    expect(parseTimeRange("8PM")).toBeNull();
  });

  it("returns null for no time", () => {
    expect(parseTimeRange("no time info")).toBeNull();
  });

  it("returns null when start equals end", () => {
    expect(parseTimeRange("8PM to 8PM")).toBeNull();
  });
});

describe("parseMultiSessionNotes", () => {
  it("parses specific-date sessions with time range and picks next upcoming", () => {
    const html =
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sun, 12 Apr 2026 2.30PM - 5PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    // Picks next upcoming session (Apr 3 may be past, so picks Apr 12 or later)
    expect(result!.date).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.endDate).toBe("2026-04-25"); // last session
  });

  it("picks next upcoming session", () => {
    // All sessions in the past except last
    const html = "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    // Should pick a future session
    expect(result!.date).not.toBeNull();
  });

  it("parses single-time sessions (no end time)", () => {
    const html =
      "<p>Sat, 28 Feb 2026 6.30PM</p><p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
  });

  it("returns endDate as last session date", () => {
    const html = "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.endDate).toBe("2026-04-25");
  });

  it("detects recurring schedule format", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    // Recurring returns a computed date, not null
    expect(result!.date).not.toBeNull();
  });

  it("returns null for empty html", () => {
    expect(parseMultiSessionNotes("")).toBeNull();
  });

  it("returns null for non-parseable content", () => {
    expect(parseMultiSessionNotes("<p>No dates here</p>")).toBeNull();
  });

  it("parses grouped-date format without year", () => {
    const html =
      "<p>27 Mar &amp; 24 Jul: 7.30pm<br>28 Mar &amp; 25 Jul: 2pm, 5pm &amp; 7.30pm<br>29 Mar &amp; 26 Jul: 2pm &amp; 5pm</p>";
    const eventDate = "Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026";
    const result = parseMultiSessionNotes(html, eventDate);
    expect(result).not.toBeNull();
    // Should pick next upcoming session (Mar past → Jul)
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
    expect(result!.endDate).toBe("2026-07-26"); // last session
  });
});

describe("parseRecurringSchedule", () => {
  it("parses 'Every Wednesdays: 8PM to 10.30PM'", () => {
    const result = parseRecurringSchedule("<p>Every Wednesdays: 8PM to 10.30PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:30");
    expect(result!.date).not.toBeNull(); // should compute next Wed date
  });

  it("parses multi-line with different days", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const result = parseRecurringSchedule(html);
    expect(result).not.toBeNull();
    // Should match today's day or next upcoming
    expect(["20:00", "21:00"]).toContain(result!.start);
  });

  it("parses day range 'Thursdays to Saturdays : 9PM to 11.30PM'", () => {
    const result = parseRecurringSchedule("<p>Thursdays to Saturdays : 9PM to 11.30PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("21:00");
    expect(result!.end).toBe("23:30");
  });

  it("parses single time without range 'Every Friday & Saturday : 8PM'", () => {
    const result = parseRecurringSchedule("<p>Every Friday &amp; Saturday : 8PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBeNull();
  });

  it("returns null for non-schedule text", () => {
    expect(parseRecurringSchedule("<p>Some random text</p>")).toBeNull();
  });
});
