/**
 * A schedule of dates and of weekdays (#667): "Sat, 12 Dec 2026 1PM - 4PM" under "December
 * 2026 Schedule", "Saturdays & Sundays : 9AM - 12PM" under "January 2027 Schedule". The
 * dates were taken for all of it, so the weekly shows were on no day of the site.
 *
 * The notes are SISTIC details of 2026-12-24.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";

const sessionsOf = (notes: string, eventDate: string) =>
  parseOccurrenceText(notes, eventDate)
    ?.occurrences?.map((o) => `${o.date} ${o.start_time}-${o.end_time}`)
    .sort();

// lite_fuselabs01
const GLASS =
  "<p><strong><u>December 2026 Schedule</u></strong><br>Sat, 12 Dec 2026 1PM - 4PM<br>" +
  "Sun, 13 Dec 2026 1PM - 4PM<br><br><strong><u>January 2027 Schedule</u></strong><br>" +
  "Saturdays &amp; Sundays : 9AM - 12PM &amp; 1PM - 4PM</p>";
const GLASS_RUN = "Sat, 12 Dec - Sun, 31 Jan 2027";
// lite_believermusicguitarcajon0101afeb2026
const GUITAR =
  "<p><strong><u>December 2026 Schedule</u></strong><br>Sun, 13 Dec 2026 12PM - 5PM<br>" +
  "Tue, 15 Dec 2026 2.30PM - 3.30PM<br>Thu, 17 Dec 2026 2PM - 3PM<br><br>" +
  "<strong><u>January to March 2027 Schedule</u></strong><br>Mondays - Thursdays : 11AM - 8PM<br>" +
  "Saturdays : 9AM - 5PM<br>Sundays : 12PM - 5PM<br><br>" +
  "<strong>How will my timeslot be scheduled?</strong><br>We will contact you within 3 working " +
  "days after booking to confirm your preferred timeslot.</p>";
const GUITAR_RUN = "Sun, 22 Feb - Wed, 31 Mar 2027";
// ily0427
const MUSICAL =
  "<p>Preview (Wed, 14 Apr 2027): 8pm<br>Tue - Fri: 8pm&nbsp;<br>Sat: 4pm &amp; 8pm&nbsp;<br>" +
  "Sun: 3pm<br>Sun, 25 Apr 2027: 3pm &amp; 7pm</p>";
const MUSICAL_RUN = "Wed, 14 Apr - Sun, 25 Apr 2027";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T03:00:00+08:00"), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("weekdays under the months they hold for", () => {
  it("has the weekends of January beside the two days of December", () => {
    const january = ["02", "03", "09", "10", "16", "17", "23", "24", "30", "31"];
    expect(sessionsOf(GLASS, GLASS_RUN)).toEqual([
      "2026-12-12 13:00-16:00",
      "2026-12-13 13:00-16:00",
      ...january.flatMap((d) => [`2027-01-${d} 09:00-12:00`, `2027-01-${d} 13:00-16:00`]),
    ]);
  });

  it("gives the first weekend of January as the next session, not the one after today", () => {
    expect(parseMultiSessionNotes(GLASS, GLASS_RUN)).toMatchObject({
      date: "2027-01-02",
      start: "09:00",
      endDate: "2027-01-31",
    });
  });

  it("reads three months, up to the first line that is no schedule", () => {
    const sessions = sessionsOf(GUITAR, GUITAR_RUN)!;
    expect(sessions).toHaveLength(3 + 77); // the 90 days of the quarter without its 13 Fridays
    expect(sessions.slice(0, 6)).toEqual([
      "2026-12-13 12:00-17:00",
      "2026-12-15 14:30-15:30",
      "2026-12-17 14:00-15:00",
      "2027-01-02 09:00-17:00",
      "2027-01-03 12:00-17:00",
      "2027-01-04 11:00-20:00",
    ]);
    expect(sessions.at(-1)).toBe("2027-03-31 11:00-20:00");
  });

  it("ends with the run when that is before the end of the month", () => {
    expect(sessionsOf(GLASS, "Sat, 12 Dec - Sun, 10 Jan 2027")!.at(-1)).toBe(
      "2027-01-10 13:00-16:00",
    );
  });

  // What is left of the glass workshop once December is off the page.
  it("does not carry the weekdays of January into December", () => {
    const january = GLASS.replace(/<strong><u>December.*?<br><br>/, "");
    expect(sessionsOf(january, GLASS_RUN)![0]).toBe("2027-01-02 09:00-12:00");
  });
});

describe("weekdays and dates of one run", () => {
  it("has every show of the musical, and on its last day only those of that day", () => {
    expect(sessionsOf(MUSICAL, MUSICAL_RUN)).toEqual(
      [
        ...["14 20:00", "15 20:00", "16 20:00", "17 16:00", "17 20:00", "18 15:00"],
        ...["20 20:00", "21 20:00", "22 20:00", "23 20:00", "24 16:00", "24 20:00"],
        ...["25 15:00", "25 19:00"],
      ].map((show) => `2027-04-${show}-null`),
    );
  });

  it("gives a date its own times alone", () => {
    expect(
      sessionsOf("Fri & Sat: 8pm\nSat, 16 Jan 2027: 3pm", "Fri, 08 Jan - Sat, 16 Jan 2027"),
    ).toEqual([
      "2027-01-08 20:00-null",
      "2027-01-09 20:00-null",
      "2027-01-15 20:00-null",
      "2027-01-16 15:00-null",
    ]);
  });
});

describe("another text is read as before", () => {
  it.each([
    [
      "dates and weekdays without the days of the run",
      "Fri & Sat: 8pm\nSat, 16 Jan 2027: 3pm",
      "January 2027",
      ["2027-01-16 15:00-null"],
    ],
    [
      "dates, weekdays and another line",
      "Sat, 16 Jan 2027: 3pm\nGallery hours\nTue - Sun: 10am - 7pm",
      "Fri, 08 Jan - Sat, 16 Jan 2027",
      ["2027-01-16 15:00-null"],
    ],
    [
      "weekdays above a heading with months",
      "Fri: 8pm\nJanuary 2027 Sessions\nSat, 16 Jan 2027: 3pm\nSun: 2pm",
      "Fri, 04 Dec - Sun, 31 Jan 2027",
      ["2027-01-16 15:00-null"],
    ],
    [
      "months that have dates only",
      "January 2027 Sessions\nSun, 03 Jan 2027 10AM - 1PM\nFebruary 2027 Sessions\nSun, 14 Feb 2027 10AM - 1PM",
      "Sun, 07 Sep - Sun, 14 Feb 2027",
      ["2027-01-03 10:00-13:00", "2027-02-14 10:00-13:00"],
    ],
  ])("%s", (_, notes, eventDate, sessions) => {
    expect(sessionsOf(notes, eventDate)).toEqual(sessions);
  });

  // The weeks below the line were on no day: more is lost than with one week for the whole
  // run, which is the reading of before.
  describe("a schedule that goes on below a line that is no schedule", () => {
    const run = "Sat, 12 Dec - Sun, 28 Feb 2027";
    const JANUARY = "January 2027 Schedule\nSaturdays : 9AM - 12PM";

    it.each([
      [
        "a remark",
        "*No class on public holidays\nFebruary 2027 Schedule\nSundays : 1PM - 4PM",
        [0, 6],
      ],
      ["a remark on the line itself", "Sundays : 1PM - 4PM (except 10 Jan)", [0, 6]],
      ["a month without a year", "February Schedule\nSundays : 1PM - 4PM", [0, 6]],
      ["a month of classes", "February 2027 Classes\nSundays : 1PM - 4PM", [0, 6]],
      ["a remark beside the day", "Sundays (Beginner) : 1PM - 4PM", [0, 6]],
      ["the time on the next line", "Sundays\n1PM - 4PM", [0, 6]],
      ["a date", "*No class on public holidays\nSat, 06 Feb 2027 1PM - 4PM", [6]],
    ])("%s", (_, below, weekdays) => {
      const parsed = parseOccurrenceText(`${JANUARY}\n${below}`, run)!;
      expect(parsed.occurrences).toBeUndefined();
      expect(parsed.weekdays).toEqual(weekdays);
    });
  });

  it.each(["Apron provided", "Marina Square"])("%s is no month", (line) => {
    const notes = `January 2027 Schedule\nSaturdays : 9AM - 12PM\n${line}`;
    const saturdays = ["02", "09", "16", "23", "30"].map((day) => `2027-01-${day} 09:00-12:00`);
    expect(sessionsOf(notes, "Sat, 12 Dec - Sun, 28 Feb 2027")).toEqual(saturdays);
  });

  // Each period holds for the weekdays under it. They were taken for the whole run.
  it("weekdays under periods of their own", () => {
    const notes =
      "Fri, 1 Jan - Sun, 10 Jan 2027\nFri & Sat: 8pm\nMon, 11 Jan - Sun, 24 Jan 2027\nSun: 3pm\n" +
      "Sat, 30 Jan 2027: 2pm";
    expect(sessionsOf(notes, "Fri, 01 Jan - Sat, 30 Jan 2027")).toEqual(["2027-01-30 14:00-null"]);
  });

  it("weekdays under a period in a month", () => {
    const notes = "January 2027 Schedule\n1 Jan - 10 Jan 2027\nSaturdays : 9AM - 12PM";
    expect(sessionsOf(notes, "Fri, 01 Jan - Sun, 31 Jan 2027")).toBeUndefined();
  });

  // lite_botanicalblueprintws0126: no year on the month, and weekdays that stand before it.
  it("weekdays before a month without a year", () => {
    const parsed = parseOccurrenceText(
      "<p>Every Saturday : 11AM - 1PM<br><strong>June Schedule</strong><br>Every Friday : 2PM - 4PM</p>",
      "Sat, 07 Mar - Sun, 27 Jun 2027",
    )!;
    expect(parsed.occurrences).toBeUndefined();
    expect(parsed.weekdays).toEqual([5, 6]);
  });
});
