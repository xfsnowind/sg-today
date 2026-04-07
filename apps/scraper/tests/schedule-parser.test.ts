import { describe, it, expect } from "vitest";
import {
  extractDaysFromText,
  parseRecurringSchedule,
  parseMultiSessionNotes,
  DAY_MAP,
} from "../src/lib/schedule-parser.js";

describe("DAY_MAP", () => {
  it("maps sun to 0 and sat to 6", () => {
    expect(DAY_MAP.sun).toBe(0);
    expect(DAY_MAP.sat).toBe(6);
  });

  it("maps full names", () => {
    expect(DAY_MAP.monday).toBe(1);
    expect(DAY_MAP.friday).toBe(5);
  });

  it("maps plural names", () => {
    expect(DAY_MAP.tuesdays).toBe(2);
    expect(DAY_MAP.saturdays).toBe(6);
  });
});

describe("extractDaysFromText", () => {
  it("extracts single day", () => {
    expect(extractDaysFromText("Every Saturday")).toContain(6);
  });

  it("extracts multiple days with &", () => {
    const days = extractDaysFromText("Fridays & Saturdays");
    expect(days).toContain(5);
    expect(days).toContain(6);
  });

  it("extracts day range with 'to'", () => {
    const days = extractDaysFromText("Tuesday to Sunday");
    expect(days).toEqual(expect.arrayContaining([2, 3, 4, 5, 6, 0]));
    expect(days).not.toContain(1); // Monday excluded
  });

  it("extracts day range with dash", () => {
    const days = extractDaysFromText("Thursday - Saturday");
    expect(days).toEqual(expect.arrayContaining([4, 5, 6]));
  });

  it("extracts days with 'and'", () => {
    const days = extractDaysFromText("Friday and Saturday");
    expect(days).toContain(5);
    expect(days).toContain(6);
  });

  it("returns empty for no day names", () => {
    expect(extractDaysFromText("no days here")).toHaveLength(0);
  });
});

describe("parseRecurringSchedule", () => {
  it("parses 'Every Wednesdays: 8PM to 10.30PM'", () => {
    const r = parseRecurringSchedule("<p>Every Wednesdays: 8PM to 10.30PM</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBe("20:00");
    expect(r!.end).toBe("22:30");
    expect(r!.date).not.toBeNull();
  });

  it("parses multi-line different days", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const r = parseRecurringSchedule(html);
    expect(r).not.toBeNull();
    expect(["20:00", "21:00"]).toContain(r!.start);
  });

  it("parses day range 'Thursdays to Saturdays : 9PM to 11.30PM'", () => {
    const r = parseRecurringSchedule("<p>Thursdays to Saturdays : 9PM to 11.30PM</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBe("21:00");
    expect(r!.end).toBe("23:30");
  });

  it("parses day range with dash 'Tuesday - Sunday : 11AM - 6PM'", () => {
    const r = parseRecurringSchedule("<p>Tuesday - Sunday : 11AM - 6PM</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBe("11:00");
    expect(r!.end).toBe("18:00");
  });

  it("parses single time without range", () => {
    const r = parseRecurringSchedule("<p>Every Friday &amp; Saturday : 8PM</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBe("20:00");
    expect(r!.end).toBeNull();
  });

  it("handles Closed on Mondays", () => {
    const r = parseRecurringSchedule("<p>Closed on Mondays 10.00am - 6.00pm</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBe("10:00");
    expect(r!.end).toBe("18:00");
    expect(r!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("handles comma-delimited day+time 'Friday, 2PM to 5PM'", () => {
    const r = parseRecurringSchedule("<p>Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM</p>");
    expect(r).not.toBeNull();
    expect(r!.start).toBeDefined();
  });

  it("returns null for non-schedule text", () => {
    expect(parseRecurringSchedule("<p>Some random text</p>")).toBeNull();
  });

  it("computes next occurrence date (not null)", () => {
    const r = parseRecurringSchedule("<p>Every Saturday : 2PM</p>");
    expect(r).not.toBeNull();
    expect(r!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("parseMultiSessionNotes", () => {
  it("parses specific-date sessions with time range", () => {
    const html = "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).not.toBeNull();
    expect(r!.date).toBeDefined();
    expect(r!.endDate).toBe("2026-04-25");
  });

  it("parses single-time sessions (no end time)", () => {
    const html =
      "<p>Sat, 28 Feb 2026 6.30PM</p><p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).not.toBeNull();
    expect(r!.start).toBeDefined();
  });

  it("parses sessions in single <p> block (no <br>)", () => {
    const html =
      "<p>Sat, 14 Mar 2026 10.30AM Sat, 21 Mar 2026 10.30AM Sat, 04 Apr 2026 10.30AM Sat, 25 Apr 2026 10.30AM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).not.toBeNull();
    // Should find all 4 sessions
    expect(r!.endDate).toBe("2026-04-25");
  });

  it("detects recurring schedule format", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).not.toBeNull();
    expect(r!.date).not.toBeNull();
  });

  it("parses grouped-date format with year inference", () => {
    const html = "<p>27 Mar &amp; 24 Jul: 7.30pm<br>28 Mar &amp; 25 Jul: 2pm, 5pm &amp; 7.30pm</p>";
    const r = parseMultiSessionNotes(
      html,
      "Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026",
    );
    expect(r).not.toBeNull();
    expect(r!.start).toBeDefined();
    expect(r!.endDate).toBe("2026-07-25");
  });

  it("returns null for empty html", () => {
    expect(parseMultiSessionNotes("")).toBeNull();
  });

  it("returns null for non-parseable content", () => {
    expect(parseMultiSessionNotes("<p>No dates here</p>")).toBeNull();
  });

  it("picks next upcoming session for specific dates", () => {
    // All past except last
    const html = "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).not.toBeNull();
    expect(r!.date).not.toBeNull();
  });

  it("returns endDate as last session date", () => {
    const html = "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r!.endDate).toBe("2026-04-25");
  });
});
