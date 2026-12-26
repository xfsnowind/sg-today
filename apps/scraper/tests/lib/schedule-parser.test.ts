import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  parseRecurringSchedule,
  parseMultiSessionNotes,
  parseEventDateExplicit,
} from "../../src/lib/dates/schedule-parser.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { sessionsOfNotes } from "../helpers/sessions-of-notes.js";

// Which session counts as next depends on the day the parser runs. These cases
// were written around Sunday 12 Apr 2026 ("Apr 5 past → Apr 26 future" below),
// so both describes hold the clock at noon SGT that day.
const SUN_12_APR_NOON_SGT = new Date("2026-04-12T04:00:00Z");

describe("parseRecurringSchedule", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: SUN_12_APR_NOON_SGT, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── The weekdays a text names ───────────────────────────────────────

  const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  /** The weekdays on which a weekly text has a session. */
  const weekdaysOf = (text: string, source: string) =>
    WEEK.filter((_, i) => {
      vi.setSystemTime(new Date(Date.UTC(2026, 3, 12 + i, 4)));
      return parseRecurringSchedule(text, source)?.date === `2026-04-${12 + i}`;
    }).join(" ");

  // An eventbrite text is a description, and is read line by line only.
  describe.each(["sistic", "eventbrite"])("the weekdays of a text from %s", (source) => {
    it.each([
      ["Every Saturday: 8PM", "Sat"],
      ["Fridays & Saturdays: 8PM", "Fri Sat"],
      ["Friday and Saturday: 8PM", "Fri Sat"],
      ["Tuesday to Sunday: 8PM", "Sun Tue Wed Thu Fri Sat"],
      ["Thursday - Saturday: 8PM", "Thu Fri Sat"],
      ["Monday - Thursday: 8PM", "Mon Tue Wed Thu"],
      ["Tuesday – Friday: 8PM", "Tue Wed Thu Fri"],
      ["Every Wed to Sun, 2PM", "Sun Wed Thu Fri Sat"],
      ["no days here: 8PM", ""],
    ])("'%s' is %s", (text, weekdays) => {
      expect(weekdaysOf(text, source)).toBe(weekdays);
    });

    it.each([
      ["Sun", "sun sunday sundays"],
      ["Mon", "mon monday mondays"],
      ["Tue", "tue tuesday tuesdays"],
      ["Wed", "wed wednesday wednesdays"],
      ["Thu", "thu thur thurs thursday thursdays"],
      ["Fri", "fri friday fridays"],
      ["Sat", "sat saturday saturdays"],
    ])("%s is written as each of: %s", (weekday, names) => {
      for (const name of names.split(" ")) {
        expect(weekdaysOf(`Every ${name}: 8PM`, source), name).toBe(weekday);
      }
    });
  });

  // ── Standard colon-separated patterns ─ ──────────────────────────────────

  it("'Every Wednesdays: 8PM to 10.30PM'", () => {
    const r = parseRecurringSchedule("<p>Every Wednesdays: 8PM to 10.30PM</p>");
    expect(r).toEqual({ start: "20:00", end: "22:30", date: "2026-04-15", endDate: null });
  });

  it("'Every Thursdays : 8PM to 10.30PM' + 'Every Fridays & Saturdays'", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const r = parseRecurringSchedule(html);
    // The Thursday line, the next session on Sun 12 Apr.
    expect(r).toEqual({ start: "20:00", end: "22:30", date: "2026-04-16", endDate: null });
  });

  it("'Thursdays to Saturdays : 9PM to 11.30PM'", () => {
    const r = parseRecurringSchedule("<p>Thursdays to Saturdays : 9PM to 11.30PM</p>");
    expect(r).toEqual({ start: "21:00", end: "23:30", date: "2026-04-16", endDate: null });
  });

  it("'Tuesday - Sunday : 11AM - 6PM'", () => {
    const r = parseRecurringSchedule("<p>Tuesday - Sunday : 11AM - 6PM</p>");
    expect(r).toEqual({ start: "11:00", end: "18:00", date: "2026-04-12", endDate: null });
  });

  it("'Every Friday & Saturday : 8PM' (single time, no end)", () => {
    const r = parseRecurringSchedule("<p>Every Friday &amp; Saturday : 8PM</p>");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-04-17", endDate: null });
  });

  it("'Saturday & Sunday : 3PM - 5PM'", () => {
    const r = parseRecurringSchedule("<p>Saturday &amp; Sunday : 3PM - 5PM</p>");
    expect(r).toEqual({ start: "15:00", end: "17:00", date: "2026-04-12", endDate: null });
  });

  it("'Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM'", () => {
    const r = parseRecurringSchedule(
      "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>",
    );
    expect(r).toEqual({ start: "11:00", end: null, date: "2026-04-12", endDate: null });
  });

  it("'Every Tuesday & Thursday : 4PM - 6PM / Every Saturday : 10AM - 12PM'", () => {
    const r = parseRecurringSchedule(
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM<br>Every Saturday : 10AM - 12PM</p>",
    );
    expect(r).toEqual({ start: "16:00", end: "18:00", date: "2026-04-14", endDate: null });
  });

  it("'Tuesday: 7PM - 10PM / Friday - Sunday : 10AM - 1PM'", () => {
    const r = parseRecurringSchedule(
      "<p>Tuesday: 7PM - 10PM</p><p>Friday - Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>",
    );
    expect(r).toEqual({ start: "10:00", end: "13:00", date: "2026-04-12", endDate: null });
  });

  it("'Monday - Thursday : 10AM - 9.30PM' multi-day block", () => {
    const r = parseRecurringSchedule(
      "<p>Monday - Thursday : 10AM - 9.30PM</p><p>Friday : 10AM - 7PM</p><p>Saturday : 9AM - 7PM</p><p>Sunday : 12PM - 7PM</p>",
    );
    expect(r).toEqual({ start: "12:00", end: "19:00", date: "2026-04-12", endDate: null });
  });

  it("'Tuesdays, Thursdays & Saturdays : 10AM or 2PM'", () => {
    const r = parseRecurringSchedule("<p>Tuesdays, Thursdays &amp; Saturdays : 10AM or 2PM</p>");
    expect(r).toEqual({ start: "10:00", end: null, date: "2026-04-14", endDate: null });
  });

  it("'Every Saturday : 2.30PM - 4.30PM / Every Sunday : 11AM - 1PM'", () => {
    const r = parseRecurringSchedule(
      "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>",
    );
    expect(r).toEqual({ start: "11:00", end: "13:00", date: "2026-04-12", endDate: null });
  });

  it("'Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM'", () => {
    const r = parseRecurringSchedule("<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>");
    expect(r).toEqual({ start: "13:00", end: null, date: "2026-04-12", endDate: null });
  });

  it("'Every Monday - Saturday : 10.45AM - 12.30PM'", () => {
    const r = parseRecurringSchedule(
      "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM</p>",
    );
    expect(r).toEqual({ start: "10:45", end: "12:30", date: "2026-04-13", endDate: null });
  });

  it("'Every Friday and Saturday: 10AM - 1PM'", () => {
    const r = parseRecurringSchedule("<p>Every Friday and Saturday: 10AM - 1PM</p>");
    expect(r).toEqual({ start: "10:00", end: "13:00", date: "2026-04-17", endDate: null });
  });

  it("'Tuesday to Friday: 10AM - 3PM'", () => {
    const r = parseRecurringSchedule("<p>Tuesday to Friday: 10AM - 3PM</p>");
    expect(r).toEqual({ start: "10:00", end: "15:00", date: "2026-04-14", endDate: null });
  });

  it("'Every Saturdays : 10AM & 11AM'", () => {
    const r = parseRecurringSchedule("<p>Every Saturdays : 10AM &amp; 11AM</p>");
    expect(r).toEqual({ start: "10:00", end: null, date: "2026-04-18", endDate: null });
  });

  it("'Every Saturday, 2PM - 3PM' (comma before time, single day)", () => {
    const r = parseRecurringSchedule("<p>Every Saturday, 2PM - 3PM</p>");
    expect(r).toEqual({ start: "14:00", end: "15:00", date: "2026-04-18", endDate: null });
  });

  it("'Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM'", () => {
    const r = parseRecurringSchedule("<p>Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM</p>");
    expect(r).toEqual({ start: "13:00", end: "16:00", date: "2026-04-12", endDate: null });
  });

  // ── GAP 1 FIX: day-range + comma + time (no colon) ───────────────────

  it("'Every Wed to Sun, 2PM' — day range comma time (was returning null)", () => {
    const r = parseRecurringSchedule("<p>Every Wed to Sun, 2PM</p>");
    // Sun 12 Apr, a day of the Wed-Sun range, with 2PM still ahead at noon.
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-04-12", endDate: null });
  });

  it("'Wed to Sun, 2PM - 5PM' — day range comma time range", () => {
    const r = parseRecurringSchedule("<p>Wed to Sun, 2PM - 5PM</p>");
    expect(r).toEqual({ start: "14:00", end: "17:00", date: "2026-04-12", endDate: null });
  });

  // ── GAP 2 FIX: em-dash in hasDayNames check ──────────────────────────

  it("'Tue – Thu: 8pm' — em dash separator detected by hasDayNames", () => {
    const r = parseRecurringSchedule("<p>Tue – Thu: 8pm</p>");
    // Tue 14 Apr, the first day of the range after Sun 12 Apr.
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-04-14", endDate: null });
  });

  it("'Tue – Fri: 7.30pm / Sat : 2.30pm / Sun : 1.30pm' (Les Misérables-style)", () => {
    const html = "<p>Tue – Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>";
    const r = parseRecurringSchedule(html);
    expect(r).toEqual({ start: "13:30", end: null, date: "2026-04-12", endDate: null });
  });

  // ── Closed-day pattern ──────────────────────────────────────────────

  it("reads 'Closed on Mondays 10.00am - 6.00pm' as open on Monday, which is wrong (#334)", () => {
    const r = parseRecurringSchedule("<p>Closed on Mondays 10.00am - 6.00pm</p>");
    // 13 Apr is a Monday, the day the text says it is closed. Pinned so a change shows up.
    expect(r).toEqual({ start: "10:00", end: "18:00", date: "2026-04-13", endDate: null });
  });

  it("'10am - 6pm' + 'Closed on Monday' (separate lines) — closed on with time range (Tue-Sun)", () => {
    const r = parseRecurringSchedule("<p>10am - 6pm</p><p>Closed on Monday</p>");
    // Sun 12 Apr, not a Monday.
    expect(r).toEqual({ start: "10:00", end: "18:00", date: "2026-04-12", endDate: null });
  });

  it("'9am - 5pm' + 'Closed on Saturday and Sunday' (separate lines) — weekday schedule only", () => {
    const r = parseRecurringSchedule("<p>9am - 5pm</p><p>Closed on Saturday and Sunday</p>");
    // Mon 13 Apr: Sun 12 Apr is closed.
    expect(r).toEqual({ start: "09:00", end: "17:00", date: "2026-04-13", endDate: null });
  });

  it("'10am' + 'Closed on Tuesday' (separate lines) — single time only", () => {
    const r = parseRecurringSchedule("<p>10am</p><p>Closed on Tuesday</p>");
    // Sun 12 Apr, not a Tuesday.
    expect(r).toEqual({ start: "10:00", end: null, date: "2026-04-12", endDate: null });
  });

  // ── Negative cases ──────────────────────────────────────────────────

  it("returns null for non-schedule text", () => {
    expect(parseRecurringSchedule("<p>Some random text</p>")).toBeNull();
  });

  it("returns null for 'Valid from 9 Apr 2026' (season pass)", () => {
    expect(parseRecurringSchedule("<p>Valid from 9 Apr 2026</p>")).toBeNull();
  });

  // ── Date computation ────────────────────────────────────────────────

  it("computes a real YYYY-MM-DD date string", () => {
    const r = parseRecurringSchedule("<p>Every Saturday : 2PM</p>");
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-04-18", endDate: null });
  });

  // ── More multi-line programmes ──────────────────────────────────────

  it.each([
    [
      "parses multi-entry 'Every Tuesday & Thursday : 4PM - 6PM / Every Saturday : 10AM - 12PM' (Peranakan Culture)",
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>",
      { start: "16:00", end: "18:00", date: "2026-04-14", endDate: null },
    ],
    [
      "parses multi-slot 'Thursdays: 10AM - 1PM, 2PM - 5PM / Saturdays: 2PM - 5PM' (Clay Relief)",
      "<p>Thursdays: 10AM - 1PM, 2PM - 5PM</p><p>Saturdays: 2PM - 5PM</p>",
      { start: "10:00", end: "13:00", date: "2026-04-16", endDate: null },
    ],
    [
      "parses 'Tue - Fri: 7.30pm / Sat : 2.30pm & 7.30pm / Sun : 1.30pm' (Christians)",
      "<p>Tue - Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>",
      { start: "13:30", end: null, date: "2026-04-12", endDate: null },
    ],
    [
      "parses multi-day ranges 'Monday - Thursday : 10AM - 9PM / Saturday : 9AM - 7PM / Sunday : 12PM - 7PM' (Guitar Cajon)",
      "<p>Monday - Thursday : 10AM - 9PM</p><p>Saturday : 9AM - 7PM</p><p>Sunday : 12PM - 7PM</p>",
      { start: "12:00", end: "19:00", date: "2026-04-12", endDate: null },
    ],
  ])("%s", (_title, html, expected) => {
    expect(parseRecurringSchedule(html)).toEqual(expected);
  });
});

describe("parseMultiSessionNotes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: SUN_12_APR_NOON_SGT, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Specific-dated sessions (DD Mon YYYY) ───────────────────────────

  it("parses specific-date sessions with time range", () => {
    const html = "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "16:15", end: "18:45", date: "2026-04-25", endDate: "2026-04-25" });
  });

  it("picks next upcoming session over past ones", () => {
    const html = "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "16:15", end: "18:45", date: "2026-04-25", endDate: "2026-04-25" });
  });

  it("parses single-time sessions (no end time)", () => {
    const html =
      "<p>Sat, 28 Feb 2026 6.30PM</p><p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "10:30", end: null, date: "2026-04-12", endDate: "2026-04-30" });
  });

  // Without the remark about the doors, the text is read as a list of dates and nothing else.
  it.each(["<br>", "</p><p>"])("keeps a session without an end above one with it (%s)", (cut) => {
    const r = parseMultiSessionNotes(
      `<p>1 Jul 2026 7PM${cut}5 Jul 2026 2PM - 4PM</p>Doors open 30 minutes before`,
    );
    expect(r).toMatchObject({
      start: "19:00",
      end: null,
      date: "2026-07-01",
      endDate: "2026-07-05",
    });
  });

  it("parses sessions in single <p> (no <br>) — Orchids workshop", () => {
    const html =
      "<p>Sat, 14 Mar 2026 10.30AM Sat, 21 Mar 2026 10.30AM Sat, 04 Apr 2026 10.30AM Sat, 25 Apr 2026 10.30AM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "10:30", end: null, date: "2026-04-25", endDate: "2026-04-25" });
  });

  it("parses 'Mon, 30 Mar 2026 3PM Wed, 01 Apr 2026 3PM...' (plain text, multiple sessions)", () => {
    const html =
      "Mon, 30 Mar 2026 3PM Wed, 01 Apr 2026 3PM Sat, 11 Apr 2026 10AM Sat, 25 Apr 2026 3PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "15:00", end: null, date: "2026-04-25", endDate: "2026-04-25" });
  });

  it("parses 'Sat, 11 Apr 2026 2PM - 4PM Sat, 02 May 2026 2PM - 4PM...' (Beaded Shoes)", () => {
    const html =
      "Sat, 11 Apr 2026 2PM - 4PM Sat, 02 May 2026 2PM - 4PM Sat, 06 Jun 2026 2PM - 4PM Sat, 15 Aug 2026 2PM - 4PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "14:00", end: "16:00", date: "2026-05-02", endDate: "2026-08-15" });
  });

  // `end` is written on `endDate`: the first show's 9pm was the end of the last day (#834).
  it.each([
    ["when the last show does", "12PM - 1PM", { end: "13:00", endDay: undefined }],
    ["on the morning after a last night", "10PM - 1AM", { end: "01:00", endDay: "2026-04-20" }],
    ["at no known hour after a last show without one", "10PM", { end: null, endDay: undefined }],
  ])("a list with the month in full ends %s", (_, last, end) => {
    const html = `<p>Fri, 17 April 2026 8PM - 9PM</p><p>Sun, 19 April 2026 ${last}</p>`;
    expect(parseMultiSessionNotes(html)).toEqual({
      start: "20:00",
      date: "2026-04-17",
      endDate: "2026-04-19",
      ...end,
    });
  });

  it("parses 'Wed, 15 Apr 2026 4PM - 5.30PM Sun, 19 Apr 2026, 4PM - 5.30PM...'", () => {
    const html =
      "Wed, 15 Apr 2026 4PM - 5.30PM Sun, 19 Apr 2026, 4PM - 5.30PM Wed, 22 Apr 2026, 4PM - 5.30PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "16:00", end: "17:30", date: "2026-04-15", endDate: "2026-04-22" });
  });

  it("handles '4:15PM - 6:45PM' colon-style time", () => {
    const html =
      "Sat, 24 Jan 2026 4:15PM - 6:45PM Wed, 25 Feb 2026 10AM - 12.30PM Sat, 25 Apr 2026 4:15PM";
    const r = parseMultiSessionNotes(html);
    // Deliberately changed (#426): the list was read as every Saturday, so the
    // next one was 18 Apr, with no session. The start was 27:00 until #332.
    expect(r).toEqual({ start: "16:15", end: null, date: "2026-04-25", endDate: "2026-04-25" });
  });

  it("parses 'Sat, 04 Apr 2026 4PM Sat, 02 May 2026 4PM...' (no end time per session)", () => {
    const html =
      "Sat, 04 Apr 2026 4PM Sat, 02 May 2026 4PM Sat, 13 Jun 2026 4PM Sat, 04 Jul 2026 4pm";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "16:00", end: null, date: "2026-05-02", endDate: "2026-07-04" });
  });

  // ── Recurring schedule formats ───────────────────────────────────────

  it("detects recurring format and returns date", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "20:00", end: "22:30", date: "2026-04-16", endDate: null });
  });

  it("'Tuesday - Sunday : 11AM - 6PM' (KENGO KUMA exhibition)", () => {
    const r = parseMultiSessionNotes("<p>Tuesday - Sunday : 11AM - 6PM</p>");
    expect(r).toEqual({ start: "11:00", end: "18:00", date: "2026-04-12", endDate: null });
  });

  it("'Every Wed to Sun, 2PM' (Supermama — was returning null before fix)", () => {
    const r = parseMultiSessionNotes("<p>Every Wed to Sun, 2PM</p>");
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-04-12", endDate: null });
  });

  it("'Tue – Fri: 7.30pm' em-dash day range (Les Misérables-style)", () => {
    const r = parseMultiSessionNotes(
      "<p>Tue – Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>",
    );
    expect(r).toEqual({ start: "13:30", end: null, date: "2026-04-12", endDate: null });
  });

  // ── Grouped-date formats (DD Mon & DD Mon : time) ───────────────────

  it("parses 'Sun, 05 Apr & 26 Apr : 2PM - 4PM...' (Sauce Appreciation Workshop)", () => {
    const html =
      "Sun, 05 Apr &amp; 26 Apr : 2PM - 4PM Sun, 17 May &amp; 31 May : 2PM - 4PM Sun, 14 Jun &amp; 28 Jun : 2PM - 4PM";
    const r = parseMultiSessionNotes(html);
    // Deliberately changed (#265): it was 12 Apr, a Sunday with no session.
    expect(r).toEqual({ start: "14:00", end: "16:00", date: "2026-04-26", endDate: "2026-06-28" });
  });

  it("parses 'Sat, 04 Apr & 25 Apr : 3PM to 4PM...' (Spice Blending)", () => {
    const html =
      "Sat, 04 Apr &amp; 25 Apr : 3PM to 4PM Sun, 10 May &amp; 24 May : 3PM to 4PM Sun, 07 Jun &amp; 21 Jun : 3PM to 4PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "15:00", end: "16:00", date: "2026-04-25", endDate: "2026-06-21" });
  });

  it("grouped list with a weekday prefix: Apr 26 is next, not Sunday 12 Apr (#265)", () => {
    const html = "Sun, 05 Apr &amp; 26 Apr : 2PM - 3PM Sun, 17 May &amp; 31 May : 2PM - 3PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "14:00", end: "15:00", date: "2026-04-26", endDate: "2026-05-31" });
  });

  it("parses grouped-date format with year inference from eventDate", () => {
    const html = "<p>27 Mar &amp; 24 Jul: 7.30pm<br>28 Mar &amp; 25 Jul: 2pm, 5pm &amp; 7.30pm</p>";
    const r = parseMultiSessionNotes(
      html,
      "Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026",
    );
    expect(r).toEqual({ start: "19:30", end: null, date: "2026-07-24", endDate: "2026-07-25" });
  });

  it("parses '8 Apr, 22 Apr & 28 Apr: 7.30pm / 26 Apr: 5pm' (NORTH BY NORTHWEST)", () => {
    const html = "8 Apr, 22 Apr &amp; 28 Apr: 7.30pm\n26 Apr: 5pm";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "19:30", end: null, date: "2026-04-22", endDate: "2026-04-28" });
  });

  // Without the remark about the doors, the text is read as a list of dates and nothing else.
  it.each([
    ["the next one", "2026-04-10", { date: "2026-04-22", start: "19:30" }],
    ["the last one when all are over", "2026-05-10", { date: "2026-04-28", start: "17:00" }],
  ])("of grouped dates written out of order takes %s", (_, today, session) => {
    vi.setSystemTime(new Date(`${today}T12:00+08:00`));
    const notes = "26 Apr & 28 Apr: 5pm<br>8 Apr & 22 Apr: 7.30pm<br>Doors open 30 minutes before";
    expect(parseMultiSessionNotes(notes, "Wed, 8 Apr - Tue, 28 Apr 2026")).toEqual({
      ...session,
      end: null,
      endDate: "2026-04-28",
    });
  });

  // ── Non-parseable formats ────────────────────────────────────────────

  it("returns null for 'Valid from 9 Apr 2026' (SSO season pass)", () => {
    expect(parseMultiSessionNotes("<p>Valid from 9 Apr 2026</p>")).toBeNull();
  });

  it("returns null for '12.30pm & 4.00pm' (time-only, no date context)", () => {
    expect(parseMultiSessionNotes("12.30pm &amp; 4.00pm")).toBeNull();
  });

  it("returns null for empty html", () => {
    expect(parseMultiSessionNotes("")).toBeNull();
  });

  it("returns null for non-parseable content", () => {
    expect(parseMultiSessionNotes("<p>No dates here</p>")).toBeNull();
  });

  // ── endDate tracking ────────────────────────────────────────────────

  it("returns endDate from session list 'Sun, 11 Jan 2026 2PM Sun, 12 Apr 2026 2PM Mon, 13 Apr 2026 2PM'", () => {
    const html = "Sun, 11 Jan 2026 2PM Sun, 12 Apr 2026 2PM Mon, 13 Apr 2026 2PM";
    const r = parseMultiSessionNotes(html);
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-04-12", endDate: "2026-04-13" });
  });

  // ── Session notes of real SISTIC events ─────────────────────────────
  // `end` is the last session's, the day endDate names, so it can be before `start`.

  it.each([
    [
      "parses specific-date sessions with time range and picks next upcoming",
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sun, 12 Apr 2026 2.30PM - 5PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>",
      null,
      { start: "14:30", end: "18:45", date: "2026-04-12", endDate: "2026-04-25" },
    ],
    [
      "parses sessions separated by <br> tags",
      "Sat, 28 Feb 2026 6.30PM<br>Fri, 20 Mar 2026 10.30AM<br>Sun, 12 Apr 2026 10.30AM<br>Thu, 30 Apr 2026, 1PM",
      null,
      { start: "10:30", end: null, date: "2026-04-12", endDate: "2026-04-30" },
    ],
    [
      "parses sessions separated by <br/> (self-closing) tags",
      "Fri, 10 Apr 2026 11AM - 12.30PM<br/>Fri, 24 Apr 2026 11AM - 12.30PM",
      null,
      { start: "11:00", end: "12:30", date: "2026-04-24", endDate: "2026-04-24" },
    ],
    [
      "handles mixed range and single-time sessions in the same block",
      "<p>Sat, 11 Apr 2026 10AM - 12.30PM</p><p>Tue, 14 Apr 2026 2PM</p>",
      null,
      { start: "14:00", end: null, date: "2026-04-14", endDate: "2026-04-14" },
    ],
    [
      "parses grouped-date format without year",
      "<p>27 Mar &amp; 24 Jul: 7.30pm<br>28 Mar &amp; 25 Jul: 2pm, 5pm &amp; 7.30pm<br>29 Mar &amp; 26 Jul: 2pm &amp; 5pm</p>",
      "Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026",
      { start: "19:30", end: null, date: "2026-07-24", endDate: "2026-07-26" },
    ],
    [
      "parses Chinese Calligraphy single-time sessions (Group A)",
      "<p>Sun, 11 Jan 2026 2PM</p><p>Sun, 12 Apr 2026 2PM</p><p>Mon, 13 Apr 2026 2PM</p>",
      null,
      { start: "14:00", end: null, date: "2026-04-12", endDate: "2026-04-13" },
    ],
    [
      "parses Landscape Painting two range sessions (Group B)",
      "<p>Tue, 31 Mar 2026 10AM - 4PM</p><p>Wed, 29 Apr 2026 10AM - 4PM</p>",
      null,
      { start: "10:00", end: "16:00", date: "2026-04-29", endDate: "2026-04-29" },
    ],
    [
      "parses Orchids repeating same-weekday single-time sessions (Group C)",
      "<p>Sat, 14 Mar 2026 10.30AM</p><p>Sat, 21 Mar 2026 10.30AM</p><p>Sat, 04 Apr 2026 10.30AM</p><p>Sat, 25 Apr 2026 10.30AM</p>",
      null,
      { start: "10:30", end: null, date: "2026-04-25", endDate: "2026-04-25" },
    ],
    [
      "parses Batik Painting mixed range sessions on different weekdays (Group C)",
      "<p>Sat, 11 Apr 2026 10AM - 12.30PM</p><p>Tue, 14 Apr 2026 2PM - 4.30PM</p><p>Sat, 09 May 2026 10AM - 12.30PM</p>",
      null,
      { start: "14:00", end: "12:30", date: "2026-04-14", endDate: "2026-05-09" },
    ],
    [
      "parses Travel Sketching colour pencils consistent 7PM-10PM range (Group C)",
      "<p>Fri, 27 Mar 2026 7PM - 10PM</p><p>Fri, 10 Apr 2026 7PM - 10PM</p><p>Fri, 17 Apr 2026 7PM - 10PM</p>",
      null,
      { start: "19:00", end: "22:00", date: "2026-04-17", endDate: "2026-04-17" },
    ],
    [
      "parses Whispers single-time monthly sessions (Group C)",
      "<p>Sat, 04 Apr 2026 4PM</p><p>Sat, 02 May 2026 4PM</p><p>Sat, 13 Jun 2026 4PM</p>",
      null,
      { start: "16:00", end: null, date: "2026-05-02", endDate: "2026-06-13" },
    ],
    [
      "parses Letterpress sessions using 'to' in time range (Group B)",
      "<p>Sat, 10 Jan 2026 2PM to 3.30PM</p><p>Sat, 24 Jan 2026 2PM to 3.30PM</p>",
      null,
      { start: "14:00", end: "15:30", date: "2026-01-24", endDate: "2026-01-24" },
    ],
    [
      "parses DJ Workshop sessions with comma before time (Group C)",
      "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p>",
      null,
      { start: "16:00", end: "17:30", date: "2026-04-15", endDate: "2026-04-19" },
    ],
    [
      "parses Art of Caricatures three future sessions (Group C)",
      "<p>Sat, 11 Apr 2026 3PM - 5PM</p><p>Sat, 09 May 2026 3PM - 5PM</p><p>Sat, 23 May 2026 3PM - 5PM</p>",
      null,
      { start: "15:00", end: "17:00", date: "2026-05-09", endDate: "2026-05-23" },
    ],
    [
      "parses Heritage Painting workshop mixed-day range sessions (Group C)",
      "<p>Sun, 22 Mar 2026 10AM - 4PM</p><p>Sun, 29 Mar 2026 10AM - 4PM</p><p>Wed, 29 Apr 2026 10AM - 4PM</p>",
      null,
      { start: "10:00", end: "16:00", date: "2026-04-29", endDate: "2026-04-29" },
    ],
    [
      "parses Beaded Shoes monthly Saturday sessions (Group B)",
      "<p>Sat, 11 Apr 2026 2PM - 4PM</p><p>Sat, 02 May 2026 2PM - 4PM</p><p>Sat, 06 Jun 2026 2PM - 4PM</p><p>Sat, 15 Aug 2026 2PM - 4PM</p>",
      null,
      { start: "14:00", end: "16:00", date: "2026-05-02", endDate: "2026-08-15" },
    ],
    [
      "parses Seascape mixed time ranges with 4:15PM colon format (Group B)",
      "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p>",
      null,
      { start: "10:00", end: "12:30", date: "2026-02-25", endDate: "2026-02-25" },
    ],
    [
      "parses Nanyang Tea two session tour (Group C)",
      "<p>Fri, 10 Apr 2026 11AM - 12.30PM</p><p>Fri, 24 Apr 2026 11AM - 12.30PM</p>",
      null,
      { start: "11:00", end: "12:30", date: "2026-04-24", endDate: "2026-04-24" },
    ],
    [
      "parses Sauce Appreciation grouped dates with day prefix (Group A)",
      "<p>Sun, 05 Apr &amp; 26 Apr : 2PM - 4PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 4PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 4PM</p>",
      "Sat, 06 Sep - Sun, 28 Jun 2026",
      { start: "14:00", end: "16:00", date: "2026-04-26", endDate: "2026-06-28" },
    ],
    [
      "parses NORTH BY NORTHWEST comma-separated grouped dates (Group C)",
      "<p>8 Apr, 22 Apr &amp; 28 Apr: 7.30pm</p><p>26 Apr: 5pm</p>",
      "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm",
      { start: "19:30", end: null, date: "2026-04-22", endDate: "2026-04-28" },
    ],
    [
      "parses Heritage in a Cup multi-day multi-slot schedule (Group A)",
      "<p>Tuesday: 7PM - 10PM</p><p>Friday - Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>",
      null,
      { start: "10:00", end: "13:00", date: "2026-04-12", endDate: null },
    ],
    [
      "parses Paint A Bloom multi-day with different time slots (Group A)",
      "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>",
      null,
      { start: "11:00", end: "13:00", date: "2026-04-12", endDate: null },
    ],
    [
      "parses Tingkat 'Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM' (Group A)",
      "<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>",
      null,
      { start: "13:00", end: null, date: "2026-04-12", endDate: null },
    ],
    [
      "parses Guitar Cajon multi-day ranges (Group A)",
      "<p>Monday - Thursday : 10AM - 9PM</p><p>Saturday : 9AM - 7PM</p><p>Sunday : 12PM - 7PM</p>",
      null,
      { start: "12:00", end: "19:00", date: "2026-04-12", endDate: null },
    ],
    [
      "parses Stained Glass 'Tuesdays, Thursdays & Saturdays : 10AM or 2PM' (Group B)",
      "<p>Tuesdays, Thursdays &amp; Saturdays : 10AM or 2PM</p>",
      null,
      { start: "10:00", end: null, date: "2026-04-14", endDate: null },
    ],
    [
      "parses DJ Ministry 'Every Saturday, 2PM - 3PM' (Group B)",
      "<p>Every Saturday, 2PM - 3PM</p>",
      null,
      { start: "14:00", end: "15:00", date: "2026-04-18", endDate: null },
    ],
    [
      "parses Peranakan Culture multi-entry 'Every Tuesday & Thursday : 4PM - 6PM Every Saturday : 10AM - 12PM' (Group B)",
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>",
      null,
      { start: "16:00", end: "18:00", date: "2026-04-14", endDate: null },
    ],
    [
      "parses Clay Relief 'Thursdays: 10AM - 1PM, 2PM - 5PM Saturdays: 2PM - 5PM' (Group C)",
      "<p>Thursdays: 10AM - 1PM, 2PM - 5PM</p><p>Saturdays: 2PM - 5PM</p>",
      null,
      { start: "10:00", end: "13:00", date: "2026-04-16", endDate: null },
    ],
    [
      "parses Capitol Jazz 'Thursdays to Saturdays : 9PM to 11.30PM' (Group C)",
      "<p>Thursdays to Saturdays : 9PM to 11.30PM</p>",
      null,
      { start: "21:00", end: "23:30", date: "2026-04-16", endDate: null },
    ],
    [
      "parses All That Jazz 'Every Friday & Saturday : 8PM' (Group C)",
      "<p>Every Friday &amp; Saturday : 8PM</p>",
      null,
      { start: "20:00", end: null, date: "2026-04-17", endDate: null },
    ],
    [
      "parses Mazu Tour 'Every Friday and Saturday: 10AM - 1PM' (Group C)",
      "<p>Every Friday and Saturday: 10AM - 1PM</p>",
      null,
      { start: "10:00", end: "13:00", date: "2026-04-17", endDate: null },
    ],
    [
      "parses Peranakan Heritage 'Tuesday to Friday: 10AM - 3PM' (Group C)",
      "<p>Tuesday to Friday: 10AM - 3PM</p>",
      null,
      { start: "10:00", end: "15:00", date: "2026-04-14", endDate: null },
    ],
    [
      "parses Gateway Kids 'Every Saturdays : 10AM & 11AM' (Group C)",
      "<p>Every Saturdays : 10AM &amp; 11AM</p>",
      null,
      { start: "10:00", end: null, date: "2026-04-18", endDate: null },
    ],
    [
      "parses Kueh Magnet inline schedule 'Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM' (Group A)",
      "<p>Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM</p>",
      null,
      { start: "13:00", end: "16:00", date: "2026-04-12", endDate: null },
    ],
    [
      "parses Christians 'Tue - Fri: 7.30pm Sat : 2.30pm & 7.30pm Sun : 1.30pm' (Group A)",
      "<p>Tue - Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>",
      null,
      { start: "13:30", end: null, date: "2026-04-12", endDate: null },
    ],
    [
      "parses Pastries Tour 'Every Monday - Saturday : 10.45AM - 12.30PM' (Group C)",
      "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM</p>",
      null,
      { start: "10:45", end: "12:30", date: "2026-04-13", endDate: null },
    ],
    [
      "parses Common Touch 'Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM' (Group A)",
      "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>",
      null,
      { start: "11:00", end: null, date: "2026-04-12", endDate: null },
    ],
    [
      "parses Nostalgic Foodie 'Saturday & Sunday : 3PM - 5PM' (Group A)",
      "<p>Saturday &amp; Sunday : 3PM - 5PM</p>",
      null,
      { start: "15:00", end: "17:00", date: "2026-04-12", endDate: null },
    ],
    [
      "returns null for time-only pattern '12.30pm & 4.00pm' (Group C)",
      "<p>12.30pm &amp; 4.00pm</p>",
      null,
      null,
    ],
  ])("%s", (_title, html, eventDate, expected) => {
    expect(parseMultiSessionNotes(html, eventDate ?? undefined)).toEqual(expected);
  });
});

// The daily scrape runs at 03:00 SGT, which is 19:00 UTC the day before, so
// "today" for a session list has to be the SGT calendar day (#70).
describe("parseMultiSessionNotes: the upcoming session is judged in SGT", () => {
  const AT_0300_SGT_20_DEC = new Date("2026-12-19T19:00:00Z");
  const AT_1200_SGT_20_DEC = new Date("2026-12-20T04:00:00Z");
  const AT_0100_SGT_1_JAN = new Date("2026-12-31T17:00:00Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  it("at 03:00 SGT skips a dated session that was yesterday in SGT", () => {
    vi.useFakeTimers({ now: AT_0300_SGT_20_DEC });
    const r = parseMultiSessionNotes("<p>19 Dec 2026, 7pm</p><p>21 Dec 2026, 7pm</p>");
    expect(r).toEqual({ start: "19:00", end: null, date: "2026-12-21", endDate: "2026-12-21" });
  });

  it("at 03:00 SGT picks tonight's show of a nightly run, not last night's", () => {
    vi.useFakeTimers({ now: AT_0300_SGT_20_DEC });
    const r = parseMultiSessionNotes(
      "<p>19 Dec 2026, 8pm</p><p>20 Dec 2026, 8pm</p><p>21 Dec 2026, 8pm</p>",
    );
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-20", endDate: "2026-12-21" });
  });

  it("at 03:00 SGT skips yesterday's session in the grouped-dates form", () => {
    vi.useFakeTimers({ now: AT_0300_SGT_20_DEC });
    const r = parseMultiSessionNotes("<p>19 Dec & 21 Dec: 7pm</p>", "Sat, 19 Dec 2026");
    expect(r).toEqual({ start: "19:00", end: null, date: "2026-12-21", endDate: "2026-12-21" });
  });

  it("at 01:00 SGT on 1 Jan gives a year-less grouped date the SGT year", () => {
    vi.useFakeTimers({ now: AT_0100_SGT_1_JAN });
    const r = parseMultiSessionNotes("<p>2 Jan & 3 Jan: 7pm</p>");
    expect(r).toEqual({ start: "19:00", end: null, date: "2027-01-02", endDate: "2027-01-03" });
  });

  it("at 12:00 SGT the same list already gave the right answer", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes("<p>19 Dec 2026, 7pm</p><p>21 Dec 2026, 7pm</p>");
    expect(r).toEqual({ start: "19:00", end: null, date: "2026-12-21", endDate: "2026-12-21" });
  });
});

// SISTIC's `event_date_notes` lists grouped sessions without a year
// ("30 Dec & 31 Dec: 8pm"), so the year comes from `event_date` or the
// clock. A run that crosses New Year must put December and January in
// different years (#122).
describe("parseMultiSessionNotes: grouped dates across New Year", () => {
  const AT_1200_SGT_20_DEC = new Date("2026-12-20T04:00:00Z");
  const NOTES = "30 Dec & 31 Dec: 8pm<br>2 Jan & 3 Jan: 8pm";

  afterEach(() => {
    vi.useRealTimers();
  });

  it("event_date with the year only at the end ('30 Dec - 14 Feb 2027', a real SISTIC shape)", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes(NOTES, "30 Dec - 14 Feb 2027");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-30", endDate: "2027-01-03" });
  });

  it("event_date with both years ('Wed, 30 Dec 2026 - Sun, 14 Feb 2027')", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes(NOTES, "Wed, 30 Dec 2026 - Sun, 14 Feb 2027");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-30", endDate: "2027-01-03" });
  });

  it("event_date with both years: sessions only in the later year take that year", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes("6 Feb & 7 Feb: 8pm", "Wed, 30 Dec 2026 - Sun, 14 Feb 2027");
    expect(r).toEqual({ start: "20:00", end: null, date: "2027-02-06", endDate: "2027-02-07" });
  });

  it("lines grouped by showtime, not by date, still get one year each", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes(
      "30 Dec & 2 Jan: 8pm<br>31 Dec & 3 Jan: 2pm",
      "30 Dec - 14 Feb 2027",
    );
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-30", endDate: "2027-01-03" });
  });

  // A run longer than six months: every date of the later year is less than
  // six months before the start, but it is still in the later year.
  it("a nine-month run ('Fri, 15 May - Sat, 27 Feb 2027', 22 live SISTIC rows)", () => {
    vi.useFakeTimers({ now: new Date("2026-12-20T19:00:00Z") }); // 03:00 SGT 21 Dec
    const r = parseMultiSessionNotes(
      "15 May & 16 May: 8pm<br>26 Feb & 27 Feb: 8pm",
      "Fri, 15 May - Sat, 27 Feb 2027",
    );
    expect(r).toEqual({ start: "20:00", end: null, date: "2027-02-26", endDate: "2027-02-27" });
  });

  // "2000hrs" is a time, not a year: only a 20xx word counts as a year.
  it("a 24-hour time in event_date is not a year ('Season 2027: ... (2000hrs)')", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes(
      "2 Jan & 3 Jan : 8pm (2000hrs)",
      "Season 2027: 2 Jan & 3 Jan : 8pm (2000hrs)",
    );
    expect(r).toEqual({ start: "20:00", end: null, date: "2027-01-02", endDate: "2027-01-03" });
  });

  it("a nine-month run ('Sun, 28 Sep - Sun, 21 Jun 2026', 19 live SISTIC rows)", () => {
    vi.useFakeTimers({ now: new Date("2025-11-30T19:00:00Z") }); // 03:00 SGT 1 Dec
    const r = parseMultiSessionNotes(
      "28 Sep & 5 Oct: 3pm<br>14 Jun & 21 Jun: 3pm",
      "Sun, 28 Sep - Sun, 21 Jun 2026",
    );
    expect(r).toEqual({ start: "15:00", end: null, date: "2026-06-14", endDate: "2026-06-21" });
  });

  it("a session the day before the run starts stays in the run's year", () => {
    vi.useFakeTimers({ now: new Date("2026-04-01T04:00:00Z") });
    const r = parseMultiSessionNotes("17 Apr & 18 Apr: 8pm", "Sat, 18 Apr - Sat, 16 May 2026");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-04-17", endDate: "2026-04-18" });
  });

  it("a session after the run ends keeps the earliest year event_date names", () => {
    vi.useFakeTimers({ now: new Date("2026-12-20T19:00:00Z") });
    const r = parseMultiSessionNotes("26 Feb & 6 Mar: 8pm", "Fri, 15 May - Sat, 27 Feb 2027");
    expect(r).toEqual({ start: "20:00", end: null, date: "2027-02-26", endDate: "2027-03-06" });
  });

  it("event_date names only the first day: a January session is the next January", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes("30 Dec & 2 Jan: 8pm", "From Wed, 30 Dec 2026");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-30", endDate: "2027-01-02" });
  });

  it("event_date names only the first day: a session late in that year stays in it", () => {
    vi.useFakeTimers({ now: new Date("2026-03-01T04:00:00Z") });
    const r = parseMultiSessionNotes("7 Mar & 5 Dec: 2pm", "From Sat, 7 Mar 2026");
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-03-07", endDate: "2026-12-05" });
  });

  it("no event_date: a January session seen in December is next January", () => {
    vi.useFakeTimers({ now: AT_1200_SGT_20_DEC });
    const r = parseMultiSessionNotes("2 Jan & 3 Jan: 8pm");
    expect(r).toEqual({ start: "20:00", end: null, date: "2027-01-02", endDate: "2027-01-03" });
  });

  it("no event_date: a session earlier this year stays in this year", () => {
    vi.useFakeTimers({ now: new Date("2026-06-15T04:00:00Z") });
    const r = parseMultiSessionNotes("13 Mar & 15 Apr: 2pm");
    expect(r).toEqual({ start: "14:00", end: null, date: "2026-04-15", endDate: "2026-04-15" });
  });
});

// A list with one line more than its dates is read by the older reader of grouped
// dates, a list of nothing else by the newer one (#265). They give the same sessions.
describe.each([
  ["a list of grouped dates", ""],
  ["a list of grouped dates with a remark", "<br>Meet the artist after the show"],
])("parseMultiSessionNotes: %s", (_what, remark) => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["13 Mar & 15 Apr : 2pm", "2026-03-01", ["2026-03-13 14:00", "2026-04-15 14:00"]],
    [
      "13 Mar & 14 Mar : 10am<br>15 Apr : 3pm",
      "2026-03-01",
      ["2026-03-13 10:00", "2026-03-14 10:00", "2026-04-15 15:00"],
    ],
    ["<p>13 Mar &amp; 14 Mar : 2pm</p>", "2026-03-01", ["2026-03-13 14:00", "2026-03-14 14:00"]],
    ["30 Dec & 2 Jan : 8pm", "2026-12-20", ["2026-12-30 20:00", "2027-01-02 20:00"]],
    // #269: 29 Feb of a common year was a session on 1 Mar.
    ["29 Feb & 3 Mar : 8pm", "2027-02-01", ["2027-03-03 20:00"]],
    ["29 Feb & 3 Mar : 8pm", "2028-02-01", ["2028-02-29 20:00", "2028-03-03 20:00"]],
  ])("%s, read on %s", (notes, today, sessions) => {
    expect(sessionsOfNotes(notes + remark, today)).toEqual(sessions);
  });
});

describe("parseEventDateExplicit", () => {
  // Regression for the 6 SISTIC `wrong_date` events in 2026-05-03 audit:
  // listing API set start_date to ticket-release / preview day, but the
  // detail API's `event_date` field carries the canonical performance dates
  // visible on the page. Without this parser the scraper stored the wrong
  // (preview-day) date and the audit flagged wrong_date.

  // The year window follows the SGT clock (#135), so these 2026 strings need
  // a 2026 clock.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-05-01T04:00:00Z") });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null for null/empty input", () => {
    expect(parseEventDateExplicit(null)).toBeNull();
    expect(parseEventDateExplicit("")).toBeNull();
    expect(parseEventDateExplicit("   ")).toBeNull();
  });

  it("returns null for a single date alone (preserves listing-API date)", () => {
    // Single "Sun, 5 Apr 2026, 2pm" — let the existing time-only fallback
    // handle this; don't override the listing-API date.
    expect(parseEventDateExplicit("Sun, 5 Apr 2026, 2pm")).toBeNull();
  });

  it("parses 'From Wed, 29 Jul 2026' (preview-day pattern)", () => {
    // Legally Blonde — listing API has start_date Tue 28 Jul (preview),
    // event_date is "From Wed, 29 Jul 2026". DB should store 29 Jul.
    const r = parseEventDateExplicit("From Wed, 29 Jul 2026");
    expect(r).toEqual({ firstDate: "2026-07-29", lastDate: null, time: null });
  });

  it("parses 'Fri, 15 May & Sat, 16 May 2026' (multi-day discrete)", () => {
    // Beatles — listing API has Thu 14 May (release day), actual shows
    // 15-16 May.
    const r = parseEventDateExplicit("Fri, 15 May & Sat, 16 May 2026");
    expect(r).toEqual({ firstDate: "2026-05-15", lastDate: "2026-05-16", time: null });
  });

  it("parses 'Thu, 26 Nov - Sun, 29 Nov 2026' (range)", () => {
    // Nutcracker — listing API has Wed 25 Nov; show runs 26-29 Nov.
    const r = parseEventDateExplicit("Thu, 26 Nov - Sun, 29 Nov 2026");
    expect(r).toEqual({ firstDate: "2026-11-26", lastDate: "2026-11-29", time: null });
  });

  it("parses '8 May 2026 - 24 May 2026' (no weekday prefix)", () => {
    // Odissi Festival — listing API has Mon 4 May; festival runs 8-24 May.
    const r = parseEventDateExplicit("8 May 2026 - 24 May 2026");
    expect(r).toEqual({ firstDate: "2026-05-08", lastDate: "2026-05-24", time: null });
  });

  it("parses 'Sat, 30 May 2026 - Sun, 31 May 2026, 7.30pm' (range with time)", () => {
    const r = parseEventDateExplicit("Sat, 30 May 2026 - Sun, 31 May 2026, 7.30pm");
    expect(r).toEqual({ firstDate: "2026-05-30", lastDate: "2026-05-31", time: "19:30" });
  });

  it("parses 'Tue & Wed, 23 - 24 Jun 2026' (compact range, single year)", () => {
    // Persona 5 — single-month compact range. Existing fullDate regex
    // wouldn't match the first "23" because no year follows it.
    const r = parseEventDateExplicit("Tue & Wed, 23 - 24 Jun 2026");
    expect(r).toEqual({ firstDate: "2026-06-23", lastDate: "2026-06-24", time: null });
  });

  it("handles '19 May – 14 Jun 2026' (en-dash, missing first year)", () => {
    // Charlie and the Chocolate Factory — first endpoint omits year.
    const r = parseEventDateExplicit("19 May 2026 – 14 Jun 2026");
    expect(r).toEqual({ firstDate: "2026-05-19", lastDate: "2026-06-14", time: null });
  });

  it("strips HTML tags and entities", () => {
    const r = parseEventDateExplicit("<p>Fri, 15 May &amp; Sat, 16 May 2026</p>");
    expect(r).toEqual({ firstDate: "2026-05-15", lastDate: "2026-05-16", time: null });
  });

  // P1a-Fix-5: "DD & DD Month YYYY, Xpm" — compact day-list with shared month
  // and trailing time. Audit 2026-06-21 P5 (southstar0726 — Young Moon
  // Stand-up). The earlier compactRe path captured first/last dates but
  // returned time=null, losing the "8pm" / "7.30pm" time. Widening the dateRe
  // to capture compact "&"-separated day lists routes this case through the
  // uniqueDates branch, which extracts time via timeMatch.

  it("P5 — parses '24 & 25 July 2026, 8pm' with time", () => {
    const r = parseEventDateExplicit("24 & 25 July 2026, 8pm");
    expect(r).toEqual({ firstDate: "2026-07-24", lastDate: "2026-07-25", time: "20:00" });
  });

  it("P5 — parses '6 & 7 Jun 2026, 7.30pm' (3-letter month + half-hour)", () => {
    const r = parseEventDateExplicit("6 & 7 Jun 2026, 7.30pm");
    expect(r).toEqual({ firstDate: "2026-06-06", lastDate: "2026-06-07", time: "19:30" });
  });

  it("P5 — still parses '24 & 25 July 2026' without time (no regression)", () => {
    const r = parseEventDateExplicit("24 & 25 July 2026");
    expect(r).toEqual({ firstDate: "2026-07-24", lastDate: "2026-07-25", time: null });
  });
});

// The year window stops a four-digit number after a month ("16 May 1930hrs")
// from being read as a year. It was fixed at 2024..2030, so from 2031 on no
// current-year date parsed (#135). It is now the SGT year -2..+4, which is
// 2024..2030 in 2026.
describe("parseEventDateExplicit: the year window follows the SGT clock", () => {
  const AT_NOON_SGT_1_MAR_2026 = new Date("2026-03-01T04:00:00Z");
  const AT_NOON_SGT_1_MAR_2031 = new Date("2031-03-01T04:00:00Z");
  const run = (year: number) => `Fri, 15 May & Sat, 16 May ${year}`;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("in 2031 parses a 2031 run", () => {
    vi.useFakeTimers({ now: AT_NOON_SGT_1_MAR_2031 });
    expect(parseEventDateExplicit(run(2031))).toEqual({
      firstDate: "2031-05-15",
      lastDate: "2031-05-16",
      time: null,
    });
  });

  it("in 2031 parses a compact 2031 range", () => {
    vi.useFakeTimers({ now: AT_NOON_SGT_1_MAR_2031 });
    expect(parseEventDateExplicit("Tue & Wed, 23 - 24 Jun 2031")).toEqual({
      firstDate: "2031-06-23",
      lastDate: "2031-06-24",
      time: null,
    });
  });

  it("in 2026 the window is still 2024..2030", () => {
    vi.useFakeTimers({ now: AT_NOON_SGT_1_MAR_2026 });
    expect(parseEventDateExplicit(run(2023))).toBeNull();
    expect(parseEventDateExplicit(run(2024))?.firstDate).toBe("2024-05-15");
    expect(parseEventDateExplicit(run(2030))?.firstDate).toBe("2030-05-15");
    expect(parseEventDateExplicit(run(2031))).toBeNull();
    expect(parseEventDateExplicit("Tue & Wed, 23 - 24 Jun 2031")).toBeNull();
  });

  it("still rejects a 24-hour time read as a year", () => {
    vi.useFakeTimers({ now: AT_NOON_SGT_1_MAR_2026 });
    expect(parseEventDateExplicit("Fri, 15 May 1930hrs & Sat, 16 May 1930hrs")).toBeNull();
  });

  // Deliberately changed (#135): the window used to accept 2024..2030 at any
  // clock, so in 2031 a 2028 run still parsed. It now moves with the clock,
  // and a year more than two behind the SGT year is rejected.
  it("in 2031 rejects a 2028 run", () => {
    vi.useFakeTimers({ now: AT_NOON_SGT_1_MAR_2031 });
    expect(parseEventDateExplicit(run(2028))).toBeNull();
    expect(parseEventDateExplicit(run(2029))?.firstDate).toBe("2029-05-15");
  });
});

// A day written without a year takes the year of the nearest day that has
// one. SISTIC writes the year only at the end of a range, so for a run that
// crosses New Year the one written year belongs to the END: "Wed, 30 Dec -
// Sun, 14 Feb 2027" starts in 2026 (#268). Reading the last year in the
// string put the start after the end, and sistic's step 1b then moved a
// running show's start_time to the last day of the run and cleared its end.
describe("parseEventDateExplicit: the year of a day written without one", () => {
  beforeEach(() => {
    // Wednesday 23 Dec 2026, noon SGT — the window is 2024..2030.
    vi.useFakeTimers({ now: new Date("2026-12-23T04:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads 'Wed, 30 Dec - Sun, 14 Feb 2027' as 30 Dec 2026 to 14 Feb 2027", () => {
    expect(parseEventDateExplicit("Wed, 30 Dec - Sun, 14 Feb 2027")).toEqual({
      firstDate: "2026-12-30",
      lastDate: "2027-02-14",
      time: null,
    });
  });

  it("reads 'Thu, 31 Dec - Fri, 01 Jan 2027' as New Year's Eve into New Year's Day", () => {
    // skyparknye1226 — stored as starting 1 Jan 2027 with no end.
    expect(parseEventDateExplicit("Thu, 31 Dec - Fri, 01 Jan 2027")).toEqual({
      firstDate: "2026-12-31",
      lastDate: "2027-01-01",
      time: null,
    });
  });

  it("reads a discrete cross-year list 'Wed, 30 Dec & Sat, 2 Jan 2027'", () => {
    expect(parseEventDateExplicit("Wed, 30 Dec & Sat, 2 Jan 2027")).toEqual({
      firstDate: "2026-12-30",
      lastDate: "2027-01-02",
      time: null,
    });
  });

  it("gives a year-less END the year after the start when its month is earlier", () => {
    expect(parseEventDateExplicit("Wed, 30 Dec 2026 - Sun, 14 Feb")).toEqual({
      firstDate: "2026-12-30",
      lastDate: "2027-02-14",
      time: null,
    });
  });

  it("keeps a same-year range in its one year", () => {
    expect(parseEventDateExplicit("Fri, 15 May & Sat, 16 May 2026")).toEqual({
      firstDate: "2026-05-15",
      lastDate: "2026-05-16",
      time: null,
    });
    expect(parseEventDateExplicit("19 May – 14 Jun 2026")).toEqual({
      firstDate: "2026-05-19",
      lastDate: "2026-06-14",
      time: null,
    });
  });

  it("still reads the last written year when no day carries one of its own", () => {
    expect(parseEventDateExplicit("2026 season: 15 May & 16 May")).toEqual({
      firstDate: "2026-05-15",
      lastDate: "2026-05-16",
      time: null,
    });
  });

  // #270: compactRe had no boundary before its first day, so the match began
  // inside "2023" and read 23 as the first day of the run.
  it("reads a run that began before the year window from its own year", () => {
    expect(parseEventDateExplicit("Fri, 01 Dec 2023 - Thu, 31 Dec 2026")).toEqual({
      firstDate: "2023-12-01",
      lastDate: "2026-12-31",
      time: null,
    });
    expect(parseEventDateExplicit("01 Dec 2023 - 31 Dec 2026")?.firstDate).toBe("2023-12-01");
    expect(parseEventDateExplicit("Sun, 31 Dec 2023 - Tue, 02 Jan 2024")).toEqual({
      firstDate: "2023-12-31",
      lastDate: "2024-01-02",
      time: null,
    });
    // The last day of the run is not its start.
    expect(parseEventDateExplicit("From Fri, 01 Dec 2023 - Thu, 31 Dec 2026")?.firstDate).toBe(
      "2023-12-01",
    );
  });

  it("does not read a 24-hour time right after a month as a year", () => {
    expect(parseEventDateExplicit("From Sat, 16 May 2030hrs")).toBeNull();
    expect(parseEventDateExplicit("Tue & Wed, 23 - 24 Jun 2030hrs")).toBeNull();
  });

  // #269: `event_occurrences.date` is a DATE column, and "2027-02-29" is not
  // a date. Written on an event it took every session of that event with it.
  it("returns no date for a day the calendar does not have", () => {
    expect(parseEventDateExplicit("29 Feb 2027 - 10 Dec 2027")).toBeNull();
    expect(parseEventDateExplicit("31 Apr 2026 - 10 Dec 2026")).toBeNull();
    expect(parseEventDateExplicit("29 & 30 Feb 2027")).toBeNull();
  });

  // PR #475 review: a run longer than a year started a year late. The weekday
  // SISTIC writes fits one year only; each start below is the listing's own
  // `start_date`.
  it.each([
    ["Thu, 04 Dec - Sat, 30 Jan 2027", "2025-12-04", "2027-01-30"], // lite_coolcats12
    ["Mon, 05 Jan - Sat, 30 Jan 2027", "2026-01-05", "2027-01-30"], // lite_make3pastry
    ["Sat, 06 Sep - Sun, 27 Dec 2026", "2025-09-06", "2026-12-27"], // lite_heritageinacup2025
    ["Mon, 09 Jun - Sun, 23 Jun 2030", "2025-06-09", "2030-06-23"], // sampanrides
    ["Wed, 30 Nov - Fri, 31 Dec 2027", "2022-11-30", "2027-12-31"], // cskypark2018
    ["Fri, 06 Feb - Fri, 29 Jan 2027", "2026-02-06", "2027-01-29"], // lite_thecapitoljazzclub02
  ])("takes the year the start's weekday fits: %s", (text, firstDate, lastDate) => {
    expect(parseEventDateExplicit(text)).toEqual({ firstDate, lastDate, time: null });
  });

  it("takes the year the end's weekday fits when only the start has one", () => {
    expect(parseEventDateExplicit("Thu, 04 Dec 2025 - Sat, 30 Jan")).toEqual({
      firstDate: "2025-12-04",
      lastDate: "2027-01-30",
      time: null,
    });
  });

  it("does not take a weekday for the day's own when it is not", () => {
    // A weekly cadence, and a pair of weekdays in front of a pair of days.
    for (const text of [
      "Every Sat, 15 May - 27 Jun 2026",
      "Saturdays, 15 May - 27 Jun 2026",
      "Fri & Sat, 15 May - 27 Jun 2026",
    ])
      expect(parseEventDateExplicit(text)?.firstDate, text).toBe("2026-05-15");
    expect(parseEventDateExplicit("Fri & Sat, 24 & 25 July & Sun, 2 Aug 2026")).toEqual({
      firstDate: "2026-07-24",
      lastDate: "2026-08-02",
      time: null,
    });
  });

  it("does not let a weekday overrule a year that its own weekday contradicts", () => {
    // A stored gbtb text. 27 Dec 2027 is a Monday: the source wrote the wrong
    // year, and going back to 26 Dec 2026 alone made two days a year long.
    expect(parseEventDateExplicit("Sat, 26 Dec - Sun, 27 Dec 2027")).toEqual({
      firstDate: "2027-12-26",
      lastDate: "2027-12-27",
      time: null,
    });
  });

  // PR #475 review: these read right before and a year early after.
  it.each([
    ["Sat, 20 Jun & Sat, 9 May 2026", "2026-05-09", "2026-06-20"],
    ["20 Jun & 9 May 2026", "2026-05-09", "2026-06-20"],
    ["Sat, 20 Jun, Sat, 9 May & Sun, 10 May 2026", "2026-05-09", "2026-06-20"],
    ["Sat, 20 Jun 2026 & Sat, 9 May", "2026-05-09", "2026-06-20"],
    ["Sat, 20 Jun, 2pm - 4pm & Sat, 9 May 2026", "2026-05-09", "2026-06-20"],
  ])("keeps a list out of date order in its one year: %s", (text, firstDate, lastDate) => {
    expect(parseEventDateExplicit(text)).toMatchObject({ firstDate, lastDate });
  });

  it("keeps a list in date order in its one year, however far apart its days", () => {
    expect(parseEventDateExplicit("15 Jan & 20 Dec 2026")).toMatchObject({
      firstDate: "2026-01-15",
      lastDate: "2026-12-20",
    });
  });

  // A stored gbtb text: the hyphen of "2 - 5 Nov" joins 2 and 5, not 6 and 5.
  it("does not take the days a run's times are given for as another run", () => {
    const text = "Mon, 2 Nov 2026 - Fri, 6 Nov 2026 2 - 5 Nov: 11.00am - 5.00pm 6 Nov: 11.00am";
    expect(parseEventDateExplicit(text)).toMatchObject({
      firstDate: "2026-11-02",
      lastDate: "2026-11-06",
    });
  });

  it("puts a year-less 29 Feb of a list in the leap year that is written", () => {
    expect(parseEventDateExplicit("6 Sep 2028 & 29 Feb")).toMatchObject({
      firstDate: "2028-02-29",
      lastDate: "2028-09-06",
    });
    // Not in the next one: a typo is no session 356 days later.
    expect(parseEventDateExplicit("29 Feb & 10 Mar 2027")).toBeNull();
  });

  it("gives a year behind a comma to the last day, not to every day", () => {
    expect(parseEventDateExplicit("Wed, 30 Dec - Sun, 14 Feb, 2027")).toEqual({
      firstDate: "2026-12-30",
      lastDate: "2027-02-14",
      time: null,
    });
  });

  // PR #475 review: read before, null after.
  it.each([
    ["Fri, 15 May & Sat, 16 May 1930 & Sun, 17 May 2026", "2026-05-15", "2026-05-17"],
    ["Fri, 15 May & Sat, 16 May 2000 & Sun, 17 May 2026", "2026-05-15", "2026-05-17"],
    ["23 - 24 Jun 2026at 8pm", "2026-06-23", "2026-06-24"],
    ["Tue & Wed23 - 24 Jun 2026", "2026-06-23", "2026-06-24"],
    // Stored descriptions whose line breaks are gone: the time follows the year.
    ["10-11 December 202610am to 11:30am", "2026-12-10", "2026-12-11"],
    ["1 November 202610:30am & 22 November 202610:30am", "2026-11-01", "2026-11-22"],
  ])("still reads %s", (text, firstDate, lastDate) => {
    expect(parseEventDateExplicit(text)).toMatchObject({ firstDate, lastDate });
  });

  it("still reads a year with a word glued to it", () => {
    expect(parseEventDateExplicit("From Sat, 16 May 2026at 8pm")).toEqual({
      firstDate: "2026-05-16",
      lastDate: null,
      time: "20:00",
    });
  });

  it("does not take the year's last digit for part of the time glued to it", () => {
    // "58pm" was 10pm.
    expect(parseEventDateExplicit("18 Aug - 2 Sep 20258pm")?.time).toBe("20:00");
    expect(parseEventDateExplicit("23 - 24 Jun 2026 & 1 Jul 202710.30am")?.time).toBe("10:30");
  });

  // PR #475 review: with the impossible day gone, "From" took the one day
  // left, the LAST of the run, for its start.
  it("does not start a run on its last day when its first does not exist", () => {
    expect(parseEventDateExplicit("From Sun, 29 Feb - Sun, 14 Mar 2027")).toBeNull();
    expect(parseEventDateExplicit("From 31 Apr 2026 - 10 May 2026")).toBeNull();
    expect(parseEventDateExplicit("31 Apr & 10 May & 17 May 2026")).toBeNull();
  });

  it("keeps the start of a run whose last day does not exist", () => {
    const start = (firstDate: string) => ({ firstDate, lastDate: null, time: null });
    expect(parseEventDateExplicit("Mon, 15 Feb - Mon, 29 Feb 2027")).toEqual(start("2027-02-15"));
    expect(parseEventDateExplicit("29 - 31 Apr 2026")).toEqual(start("2026-04-29"));
  });

  it("reads 29 Feb of a leap year", () => {
    expect(parseEventDateExplicit("Tue, 29 Feb - Wed, 1 Mar 2028")).toEqual({
      firstDate: "2028-02-29",
      lastDate: "2028-03-01",
      time: null,
    });
  });
});

// #269, PR #475 review: these two still rolled 29 Feb 2027 into 1 Mar.
describe("parseMultiSessionNotes: a day the calendar does not have", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T04:00:00Z") });
    resetStructureWarnings();
  });
  afterEach(() => vi.useRealTimers());

  it("is no session, with a time range or a start time only", () => {
    expect(parseMultiSessionNotes("<p>Mon, 29 Feb 2027, 2PM - 4PM</p>")).toBeNull();
    expect(parseMultiSessionNotes("<p>Mon, 29 Feb 2027, 2PM</p>")).toBeNull();
  });

  it("leaves the other sessions as they were", () => {
    expect(
      parseMultiSessionNotes(
        "<p>Sun, 28 Feb 2027, 2PM - 4PM</p><p>Mon, 29 Feb 2027, 2PM - 4PM</p>",
      ),
    ).toEqual({ start: "14:00", end: "16:00", date: "2027-02-28", endDate: "2027-02-28" });
  });
});

describe("a dropped day reaches the digest", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T04:00:00Z") });
    resetStructureWarnings();
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    [
      "parseMultiSessionNotes",
      "29 Feb 2027",
      () => parseMultiSessionNotes("<p>Mon, 29 Feb 2027, 2PM</p>", undefined, "sistic"),
    ],
    [
      "parseMultiSessionNotes, grouped dates",
      "31 Apr 2027",
      () => parseMultiSessionNotes("30 Apr & 31 Apr : 8pm", "Fri, 30 Apr 2027", "sistic"),
    ],
    [
      "parseEventDateExplicit",
      "31 Apr 2027",
      () => parseEventDateExplicit("From 31 Apr - 10 May 2027", "sistic"),
    ],
  ])("from %s", (_name, day, parse) => {
    parse();
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sistic",
        detail: `"${day}" is not on the calendar, so no date was read from it`,
        kind: "unwritten",
      }),
    ]);
  });
});

describe("parseMultiSessionNotes — full month name regression (Chinese Calligraphy)", () => {
  // Chinese Calligraphy Workshop's event_date_notes was "Sun, 5 July 2026
  // 2PM - 4PM" (full month "July", not "Jul"). The pre-fix regex required
  // exactly 3 letters and skipped this string entirely; the scraper fell
  // through to listing-API date (Jan 11 — start of long range) which was
  // wrong by 6 months.
  it("parses 'Sun, 5 July 2026 2PM - 4PM' (full month)", () => {
    const r = parseMultiSessionNotes("<p>Sun, 5 July 2026 2PM - 4PM</p>");
    expect(r).toEqual({ start: "14:00", end: "16:00", date: "2026-07-05", endDate: "2026-07-05" });
  });

  it("still parses 3-letter month 'Sun, 5 Jul 2026, 2pm-4pm'", () => {
    const r = parseMultiSessionNotes("<p>Sun, 5 Jul 2026, 2pm-4pm</p>");
    expect(r).toEqual({ start: "14:00", end: "16:00", date: "2026-07-05", endDate: "2026-07-05" });
  });
});

// SISTIC writes a run of dated sessions as "Sat, 01 Aug 2026: 9.30AM, ...".
// The weekday prefix made parseMultiSessionNotes read each line as a weekly
// slot ("every Saturday 9.30am") and drop the date, so the next session was
// the nearest matching weekday from today, often a day with no show (#133).
describe("parseMultiSessionNotes: dated session lines ('Sat, 01 Aug 2026: 9.30AM')", () => {
  // The Wheels on the Bus notes (lite_fctwheels26), as in occurrence-text-parser.test.ts.
  const WHEELS =
    "<p>Sat, 01 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 02 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Wed, 05 Aug 2026: 11.30AM<br>Thu, 06 Aug 2026: 9.30AM<br>Fri, 07 Aug 2026: 9.30AM<br>Sat, 08 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 09 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM</p>";
  const WHEELS_EVENT_DATE = "Sat, 01 Aug - Sun, 09 Aug 2026";
  const MON_27_JUL_1000_SGT = new Date("2026-07-27T02:00:00Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  it("before the run, the next session is the first dated line, not Wednesday from today", () => {
    vi.useFakeTimers({ now: MON_27_JUL_1000_SGT });
    expect(parseMultiSessionNotes(WHEELS, WHEELS_EVENT_DATE)).toEqual({
      date: "2026-08-01",
      start: "09:30",
      end: null,
      endDate: "2026-08-09",
    });
  });

  // `end` is written on `endDate`, so it is the last session's end: 16:00
  // from the first line would put end_time on 5 Aug before that show starts.
  it("the end time is the last session's, the day endDate names", () => {
    vi.useFakeTimers({ now: MON_27_JUL_1000_SGT });
    expect(
      parseMultiSessionNotes("<p>Sat, 01 Aug 2026: 2PM - 4PM<br>Wed, 05 Aug 2026: 7PM - 9PM</p>"),
    ).toEqual({ date: "2026-08-01", start: "14:00", end: "21:00", endDate: "2026-08-05" });
    expect(parseMultiSessionNotes("Sat, 01 Aug 2026: 2PM - 4PM<br>Sun, 09 Aug 2026: 7PM")).toEqual({
      date: "2026-08-01",
      start: "14:00",
      end: null,
      endDate: "2026-08-09",
    });
  });

  it("weekday lines without a date still read as a weekly schedule", () => {
    vi.useFakeTimers({ now: MON_27_JUL_1000_SGT });
    expect(
      parseMultiSessionNotes("<p>Tue – Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p>"),
    ).toEqual({ date: "2026-07-28", start: "19:30", end: null, endDate: null });
  });

  it("sessions in <li> items are separate lines", () => {
    vi.useFakeTimers({ now: MON_27_JUL_1000_SGT });
    expect(
      parseMultiSessionNotes(
        "<ul><li>Sat, 01 Aug 2026: 2PM - 4PM</li><li>Sun, 09 Aug 2026: 2PM - 4PM</li></ul>",
      ),
    ).toEqual({ date: "2026-08-01", start: "14:00", end: "16:00", endDate: "2026-08-09" });
  });
});

// The dated-line reading applies only when every line with a time is a
// "Sat, 01 Aug 2026: <time>" session. Anything else in the text keeps the
// readings that ran before #133; each expectation below is what they return.
describe("parseMultiSessionNotes: text that is not only dated session lines", () => {
  const sgt = (wallClock: string) => new Date(`${wallClock}+08:00`);

  afterEach(() => {
    vi.useRealTimers();
  });

  // Eventbrite passes the whole description (eventbrite.ts).
  it("a ticket-sales line beside the real session is not the show", () => {
    vi.useFakeTimers({ now: sgt("2026-12-21T10:00") });
    expect(
      parseMultiSessionNotes(
        "<p>1 Dec 2026: 10AM - Ticket sales open</p><p>Event: Sat, 16 Jan 2027, 7PM - 10PM</p>",
      ),
    ).toEqual({ date: "2027-01-16", start: "19:00", end: "22:00", endDate: "2027-01-16" });
  });

  it("an early-bird deadline line beside the real session is not the show", () => {
    vi.useFakeTimers({ now: sgt("2026-12-21T10:00") });
    expect(
      parseMultiSessionNotes(
        "<p>Early bird pricing until:</p><p>31 Dec 2026: 11.59PM</p><p>Join us on 16 Jan 2027 7PM - 10PM at the Hub</p>",
      ),
    ).toEqual({ date: "2027-01-16", start: "19:00", end: "22:00", endDate: "2027-01-16" });
  });

  it("a weekday-dated ticket-sales line is no session, and makes the session beside it a weekly one", () => {
    vi.useFakeTimers({ now: sgt("2026-11-25T10:00") });
    expect(
      parseMultiSessionNotes(
        "Mon, 01 Dec 2026: 10AM - Ticket sales open<br>Sat, 16 Jan 2027: 7PM - 10PM",
      ),
    ).toEqual({ date: "2026-11-28", start: "19:00", end: "22:00", endDate: null });
  });

  it("grouped dates beside one dated line keep the grouped reading across the year end", () => {
    vi.useFakeTimers({ now: sgt("2026-12-21T10:00") });
    expect(
      parseMultiSessionNotes(
        "30 Dec & 31 Dec : 8PM<br>02 Jan 2027: 3PM",
        "30 Dec 2026 - 02 Jan 2027",
      ),
    ).toEqual({ date: "2026-12-30", start: "20:00", end: null, endDate: "2027-01-02" });
  });

  it("a dated line beside one written without a colon keeps the existing reading", () => {
    vi.useFakeTimers({ now: sgt("2027-01-09T10:00") });
    expect(parseMultiSessionNotes("8 Jan 2027: 8PM<br>9 Jan 2027 2PM - 4PM")).toEqual({
      date: "2027-01-09",
      start: "14:00",
      end: "16:00",
      endDate: "2027-01-09",
    });
  });

  it("a weekly slot beside a dated line keeps the weekly reading", () => {
    vi.useFakeTimers({ now: sgt("2026-07-27T10:00") });
    expect(
      parseMultiSessionNotes("Tue – Sat: 8PM<br>Sat, 01 Aug 2026: 2PM (Relaxed performance)"),
    ).toEqual({ date: "2026-07-28", start: "20:00", end: null, endDate: null });
    vi.setSystemTime(sgt("2026-08-05T10:00"));
    expect(parseMultiSessionNotes("Sat, 01 Aug 2026: 8PM<br>Every Sunday: 3PM")).toEqual({
      date: "2026-08-08",
      start: "20:00",
      end: null,
      endDate: null,
    });
  });

  it("a weekly slot counts from the SGT day, which changes at 16:00 UTC", () => {
    vi.useFakeTimers();
    // 31 Dec 2026 is a Thursday.
    const next = (now: string) => {
      vi.setSystemTime(new Date(now));
      return ["Every Thursday: 8PM", "Every Friday: 8PM", "Every Wednesday: 8PM"].map(
        (text) => parseRecurringSchedule(text)?.date,
      );
    };
    expect(next("2026-12-31T15:59:59Z")).toEqual(["2026-12-31", "2027-01-01", "2027-01-06"]);
    expect(next("2026-12-31T16:00:00Z")).toEqual(["2027-01-07", "2027-01-01", "2027-01-06"]);
  });

  it("an impossible date (31 Sep) is no session, and with its weekday every Wednesday", () => {
    vi.useFakeTimers({ now: sgt("2026-09-01T10:00") });
    expect(parseMultiSessionNotes("31 Sep 2026: 8PM")).toBeNull();
    expect(parseMultiSessionNotes("Wed, 31 Sep 2026: 8PM")).toEqual({
      date: "2026-09-02",
      start: "20:00",
      end: null,
      endDate: null,
    });
  });

  // Deliberately changed (#426): it was read as every Saturday, with no last day.
  it("two sessions run together in one line are two sessions", () => {
    vi.useFakeTimers({ now: sgt("2026-07-27T10:00") });
    expect(
      parseMultiSessionNotes(
        "<span>Sat, 01 Aug 2026: 2PM</span><span>Sun, 09 Aug 2026: 3PM</span>",
      ),
    ).toEqual({ date: "2026-08-01", start: "14:00", end: null, endDate: "2026-08-09" });
  });

  // Without a weekday nothing reads the line as weekly, which is #133.
  it("dated lines without a weekday keep the existing reading", () => {
    vi.useFakeTimers({ now: sgt("2026-12-21T10:00") });
    expect(parseMultiSessionNotes("8 Jan 2027: 6:30PM<br>8 Jan 2027 : 8PM")).toBeNull();
  });
});
