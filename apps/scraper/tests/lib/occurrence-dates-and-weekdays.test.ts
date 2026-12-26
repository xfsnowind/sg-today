/**
 * A schedule of dates and of weekdays (#667): "Sat, 12 Dec 2026 1PM - 4PM" under "December
 * 2026 Schedule", "Saturdays & Sundays : 9AM - 12PM" under "January 2027 Schedule". The
 * dates were taken for all of it, so the weekly shows were on no day of the site.
 *
 * The notes are SISTIC details of 2026-12-24.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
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
  resetStructureWarnings();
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

// lite_commonTouchsep25, on 2026-12-25. December was on no day of the site.
describe("a month that is on every day (#833)", () => {
  const NOVEMBER =
    "<p><strong><u>November 2026 Sessions</u></strong><br>" +
    "Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM<br><br>";
  const december = (lines: string) => `<strong><u>December 2026 Sessions</u></strong><br>${lines}`;
  const DAILY = december("Daily: 11AM &amp; 3PM</p>");
  const RUN = "Mon, 01 Sep - Thu, 31 Dec 2026";
  const EVERY_DAY = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")).flatMap(
    (day) => [`2026-12-${day} 11:00-null`, `2026-12-${day} 15:00-null`],
  );
  const of = (month: string, notes: string) =>
    sessionsOf(notes, RUN)?.filter((show) => show.startsWith(month));

  it("has both shows of all 31 days beside the weekdays of November", () => {
    expect(of("2026-11", NOVEMBER + DAILY)).toHaveLength(44);
    expect(of("2026-12", NOVEMBER + DAILY)).toEqual(EVERY_DAY);
  });

  it.each([
    ["beside November", NOVEMBER + DAILY],
    ["when November is off the page", DAILY],
  ])("is next today, not on the last day of November, %s", (_, notes) => {
    expect(parseMultiSessionNotes(notes, RUN)).toMatchObject({
      date: "2026-12-24",
      start: "11:00",
      endDate: "2026-12-31",
    });
    expect(of("2026-12", notes)).toEqual(EVERY_DAY);
  });

  it.each([
    "Every day: 11AM & 3PM",
    "Everyday : 11AM & 3PM",
    "Open daily, 11AM & 3PM",
    "11AM & 3PM daily",
  ])("reads '%s' too", (line) => {
    expect(of("2026-12", NOVEMBER + december(line))).toEqual(EVERY_DAY);
  });

  it("gives a date below it its own times alone", () => {
    const notes = NOVEMBER + december("Daily: 11AM & 3PM<br>Fri, 25 Dec 2026: 2PM");
    expect(of("2026-12-25", notes)).toEqual(["2026-12-25 14:00-null"]);
    expect(of("2026-12", notes)).toHaveLength(61);
  });

  it("goes on below it to the next month", () => {
    const notes = december("Daily: 11AM<br>January 2027 Sessions<br>Saturdays: 3PM");
    expect(sessionsOf(notes, "Tue, 01 Dec - Sun, 10 Jan 2027")!.slice(-3)).toEqual([
      "2026-12-31 11:00-null",
      "2027-01-02 15:00-null",
      "2027-01-09 15:00-null",
    ]);
  });

  // November alone was kept, and the digest said nothing. The older reading has its weekdays in
  // December too.
  describe("a month with a clock that cannot be read", () => {
    const digest = (notes: string) => {
      const parsed = parseOccurrenceText(notes, RUN, "sistic");
      return { parsed, warnings: drainStructureWarnings().map(({ detail }) => detail) };
    };

    it.each([
      "Most days: 11AM & 3PM",
      "By appointment, 11AM - 3PM",
      "Daily except Mondays: 11AM & 3PM",
      "Daily: 11AM & 3PM (not on 25 Dec)",
      "Daily at 11 a.m.",
      "Opening hours: 11AM - 3PM",
      "Selected days 15:00",
      "Selected days, 1500 hrs",
      "Weekdays at noon",
    ])("does not vanish: '%s'", (line) => {
      const { parsed, warnings } = digest(NOVEMBER + december(line));
      expect(parsed?.occurrences).toBeUndefined();
      expect(parsed?.weekdays).toEqual([0, 1, 4, 5, 6]);
      expect(warnings).toEqual([
        `"${line}" cannot be read, so the other lines hold for the whole run`,
      ]);
      expect(parseMultiSessionNotes(NOVEMBER + december(line), RUN)?.date).toBe("2026-12-24");
    });

    it.each(["Most days: 11AM & 3PM", "Daily: 11AM & 3PM"])(
      "does not vanish below a remark: '%s'",
      (line) => {
        const { parsed, warnings } = digest(NOVEMBER + december(`*Closed on PH<br>${line}`));
        expect(parsed?.occurrences).toBeUndefined();
        expect(warnings).toEqual([expect.stringContaining('"*Closed on PH" cannot be read')]);
      },
    );

    it("is named in the digest when the other months have dates alone", () => {
      const { parsed, warnings } = digest(
        "November 2026 Sessions<br>Sat, 28 Nov 2026 1PM - 4PM<br>Sun, 29 Nov 2026 1PM - 4PM<br>" +
          december("Most days: 11AM & 3PM"),
      );
      expect(parsed?.occurrences).toHaveLength(2);
      expect(warnings).toEqual([
        'no show was read for "Most days: 11AM & 3PM", which cannot be read',
      ]);
    });

    // Below a date they can be the hours of the venue, and beside weekdays either of the two.
    it.each([
      ["a date", "Fri, 25 Dec 2026: 2PM<br>Daily: 10AM - 6PM"],
      ["weekdays", "Daily: 11AM<br>Sat: 11AM & 3PM"],
    ])("is not on every day when 'Daily' stands beside %s", (_, lines) => {
      const { parsed, warnings } = digest(NOVEMBER + december(lines));
      expect(parsed?.occurrences?.length ?? 0).toBeLessThan(2);
      expect(warnings).toEqual([expect.stringMatching(/"Daily: 1.*cannot be read/)]);
    });
  });

  it.each(["No class on public holidays", "Fully booked", "Tickets: SGD 25.50"])(
    "keeps November when December says no clock: '%s'",
    (line) => {
      expect(sessionsOf(NOVEMBER + december(line), RUN)).toHaveLength(44);
    },
  );
});

// All months were read, and one more sentence with a clock threw them away: the course had 52
// shows ahead, and then none (review of #842).
describe("a note below the shows of a month", () => {
  const JANUARY = "January 2027 Schedule<br>Saturdays : 9AM - 12PM<br>";
  const FEBRUARY = "February 2027 Schedule<br>Sundays : 1PM - 4PM";
  const WINTER = "Sat, 12 Dec - Sun, 28 Feb 2027";
  const digest = (notes: string, run: string) => {
    parseOccurrenceText(notes, run, "sistic");
    return drainStructureWarnings().map(({ detail, kind }) => `${kind}: ${detail}`);
  };

  it.each([
    "Bookings close at 5pm the day before.",
    "Please arrive by 10.45am for the first lesson.",
    "For enquiries, call us Mon - Fri, 10am to 6pm.",
    "Opening hours: 10am - 6pm",
  ])("keeps the shows, and the digest names it: '%s'", (note) => {
    const notes = `${GUITAR}<p>${note}</p>`;
    expect(sessionsOf(notes, GUITAR_RUN)).toEqual(sessionsOf(GUITAR, GUITAR_RUN));
    expect(parseMultiSessionNotes(notes, GUITAR_RUN)).toEqual(
      parseMultiSessionNotes(GUITAR, GUITAR_RUN),
    );
    expect(digest(notes, GUITAR_RUN)).toEqual([
      `unwritten: "${note}" is not read, and the shows of the month above it are`,
    ]);
  });

  it.each([
    ["the weekdays of the next month", FEBRUARY, "2027-02-07 13:00-16:00", 9],
    ["a date", "Sat, 06 Feb 2027 1PM - 4PM", "2027-02-06 13:00-16:00", 6],
  ])("does not end the schedule above %s", (_, below, first, shows) => {
    for (const note of ["Bring your own apron", "Bookings close at 5pm the day before"]) {
      const sessions = sessionsOf(`${JANUARY}${note}<br>${below}`, WINTER)!;
      expect(sessions).toHaveLength(shows);
      expect(sessions.slice(4, 6)).toEqual(["2027-01-30 09:00-12:00", first]);
    }
  });

  it("is not in the digest when it says nothing of a day or a time", () => {
    expect(digest(GUITAR, GUITAR_RUN)).toEqual([]);
  });

  // The hours of January are no reading of February.
  it("does not stand for a month of which nothing is read", () => {
    const notes = `${JANUARY}February 2027 Schedule<br>Most days: 11AM`;
    expect(parseOccurrenceText(notes, WINTER)?.occurrences).toBeUndefined();
  });
});

// The workshop of #833 with one more line. Every day of December was listed, and the digest said
// nothing (review of #842).
describe("days without a show below the shows of a month", () => {
  const NOVEMBER = "November 2026 Sessions<br>Every Monday & Thursday: 11AM & 3PM<br>";
  const DECEMBER = "December 2026 Sessions<br>Daily: 11AM & 3PM<br>";
  const RUN = "Mon, 01 Sep - Thu, 31 Dec 2026";
  const read = (line: string) => {
    const shows = parseOccurrenceText(`${NOVEMBER}${DECEMBER}${line}`, RUN, "sistic")?.occurrences;
    const inMonth = (month: string) => shows?.filter(({ date }) => date.startsWith(month)) ?? [];
    return {
      november: inMonth("2026-11").length,
      december: inMonth("2026-12").map(({ date, start_time }) => `${date.slice(8)} ${start_time}`),
      digest: drainStructureWarnings().map(({ detail }) => detail),
    };
  };
  const EVERY_DAY = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0"));
  const without = (...off: string[]) =>
    EVERY_DAY.filter((day) => !off.includes(day)).flatMap((day) => [
      `${day} 11:00`,
      `${day} 15:00`,
    ]);

  it.each([
    ["Closed on Mondays", without("07", "14", "21", "28")],
    ["*Except Mondays", without("07", "14", "21", "28")],
    ["Mondays: Closed", without("07", "14", "21", "28")],
    ["No sessions on Mon & Tue.", without("07", "14", "21", "28", "01", "08", "15", "22", "29")],
    ["No sessions on 25 Dec 2026", without("25")],
    ["No class on Fri, 25 December", without("25")],
    ["Fri, 25 Dec 2026: Cancelled", without("25")],
    ["(Closed on 24, 25 & 31 Dec 2026)", without("24", "25", "31")],
    ["Fri, 25 Dec 2026, 3PM: Cancelled", without().filter((show) => show !== "25 15:00")],
    ["Closed on Mondays<br>No sessions on 25 Dec", without("07", "14", "21", "28", "25")],
  ])("are taken out of that month: '%s'", (line, december) => {
    expect(read(line)).toEqual({ november: 18, december, digest: [] });
  });

  it("are not the next session", () => {
    vi.setSystemTime(new Date("2026-12-25T03:00:00+08:00"));
    const notes = `${DECEMBER}No sessions on 25 Dec 2026`;
    expect(parseMultiSessionNotes(notes, RUN)?.date).toBe("2026-12-26");
  });

  it("keep a show that has a date of its own", () => {
    const { december } = read("Mon, 21 Dec 2026: 5PM<br>Closed on Mondays");
    expect(december.filter((show) => /^(?:14|21|28)/.test(show))).toEqual(["21 17:00"]);
  });

  // The older patterns took the line for a show, and put it back (review of #848).
  it.each([
    "Sat, 26 Dec 2026 11AM: Cancelled",
    "Cancelled: Sat, 26 Dec 2026, 11AM - 12PM",
    "No session on Sat, 26 Dec 2026: 11AM",
    "No sessions on Sat, 26 Dec 2026",
  ])("are no show with a time and a day either: '%s'", (line) => {
    const notes =
      "December 2026 Sessions<br>Saturdays: 11AM - 12PM<br>Sun, 27 Dec 2026 3PM - 4PM<br>" + line;
    const shows = parseOccurrenceText(notes, "Tue, 01 Dec - Thu, 31 Dec 2026", "sistic");
    expect(shows?.occurrences?.map(({ date }) => date).sort()).toEqual([
      "2026-12-05",
      "2026-12-12",
      "2026-12-19",
      "2026-12-27",
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("are named in the digest when no show is at that time", () => {
    const line = "Closed on 26 Dec, 5pm";
    expect(read(line)).toEqual({
      november: 18,
      december: without(),
      digest: [`"${line}" is not read, and the shows of the month above it are`],
    });
  });

  it("are of the year of the month in a run of more than a year", () => {
    const shows = sessionsOf(`${GUITAR}<p>No class on 14 Feb</p>`, GUITAR_RUN)!;
    expect(shows).toHaveLength(3 + 76);
    expect(shows).not.toContain("2027-02-14 12:00-17:00");
  });

  // Which days these are is not certain.
  it.each([
    "Closed on public holidays",
    "*No class on PH",
    "Closed for private events",
    "Closed on Mondays (except 21 Dec)",
    "24 - 26 Dec: no sessions",
    "Fri, 25 Dec 2026: Fully booked",
    "Sat is the busiest day",
  ])("are named in the digest when they are not clear: '%s'", (line) => {
    expect(read(line)).toEqual({
      november: 18,
      december: without(),
      digest: [`"${line}" is not read, and the shows of the month above it are`],
    });
  });

  it("are all days of a month that is fully booked, and the next month is read", () => {
    const notes = `${NOVEMBER}December 2026 Sessions<br>Fully booked<br>January 2027 Sessions<br>Sat: 3PM`;
    const shows = sessionsOf(notes, "Mon, 02 Nov - Sun, 10 Jan 2027")!;
    expect(shows.filter((show) => show > "2026-12")).toEqual([
      "2027-01-02 15:00-null",
      "2027-01-09 15:00-null",
    ]);
  });
});

describe("a heading of months in another form (#845)", () => {
  const byDay = (notes: string, eventDate: string) => {
    const days = new Map<string, string[]>();
    for (const show of sessionsOf(notes, eventDate) ?? []) {
      const [day, times] = show.split(" ");
      days.set(day, [...(days.get(day) ?? []), times]);
    }
    return days;
  };

  // lite_sticksnstonesspooncarving42: a Tuesday had the hours of the weekend.
  it("has two months in a row", () => {
    const days = byDay(
      "<p><strong><u>October 2026 Sessions</u></strong><br>Every Sat and Sun : 11AM - 2PM &amp; " +
        "3PM - 6PM<br><br><strong><u>November &amp; December 2026 Sessions</u></strong><br>" +
        "Every Mon, Tue, Thu, Fri : 3PM - 6PM &amp; 7.30PM - 10.30PM<br>" +
        "Every Sat and Sun : 11AM - 2PM &amp; 3PM - 6PM</p>",
      "Sat, 10 Oct - Thu, 31 Dec 2026",
    );
    const weekend = ["11:00-14:00", "15:00-18:00"];
    const week = ["15:00-18:00", "19:30-22:30"];
    expect(days.get("2026-10-10")).toEqual(weekend);
    expect(days.get("2026-10-26")).toBeUndefined();
    expect(days.get("2026-11-02")).toEqual(week);
    expect(days.get("2026-11-04")).toBeUndefined();
    expect(days.get("2026-12-29")).toEqual(week);
    expect(days.get("2026-12-27")).toEqual(weekend);
    expect(days.get("2026-12-31")).toEqual(week);
    expect(days.size).toBe(7 + 25 + 27);
  });

  it.each([
    ["November & December Sessions", "2026-11-03", "2026-12-29", 9],
    ["November and December 2026 Sessions", "2026-11-03", "2026-12-29", 9],
    ["Nov - Dec Schedule", "2026-11-03", "2026-12-29", 9],
    ["November, December & January 2027 Schedule", "2026-11-03", "2027-01-26", 13],
    ["December & January Schedule", "2026-12-01", "2027-01-26", 9],
    ["December Schedule", "2026-12-01", "2026-12-29", 5],
    ["January Sessions", "2027-01-05", "2027-01-26", 4],
  ])("reads '%s' in a run that has each month once", (heading, first, last, count) => {
    const days = byDay(`${heading}\nTuesdays : 7PM - 9PM`, "Thu, 12 Feb 2026 - Sun, 31 Jan 2027");
    expect([[...days.keys()][0], [...days.keys()].at(-1), days.size]).toEqual([first, last, count]);
  });

  // The next session had the time below the empty line, and the shows did not (review of #848).
  it.each(["<br>", "<br><br>", "<br>&nbsp;<br><br>"])(
    "has the times below the weekdays, after '%s'",
    (gap) => {
      const run = "Tue, 01 Dec - Sun, 31 Jan 2027";
      const notes =
        `December 2026 Sessions<br>Saturdays${gap}11AM - 12PM<br>` +
        `January 2027 Sessions<br>Sundays${gap}1PM - 2PM`;
      const days = byDay(notes, run);
      expect([...days.keys()]).toEqual([
        ...["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"],
        ...["2027-01-03", "2027-01-10", "2027-01-17", "2027-01-24", "2027-01-31"],
      ]);
      expect(days.get("2026-12-26")).toEqual(["11:00-12:00"]);
      expect(days.get("2027-01-31")).toEqual(["13:00-14:00"]);
      expect(parseMultiSessionNotes(notes, run)).toMatchObject({
        date: "2026-12-26",
        start: "11:00",
        endDate: "2027-01-31",
      });
      parseOccurrenceText(notes, run, "sistic");
      expect(drainStructureWarnings()).toEqual([]);
    },
  );

  it("goes on below the shows of a month", () => {
    const days = byDay(
      "January 2027 Schedule\nSaturdays : 9AM - 12PM\nFebruary Schedule\nSundays : 1PM - 4PM",
      "Sat, 12 Dec - Sun, 28 Feb 2027",
    );
    expect(days.size).toBe(5 + 4);
    expect(days.get("2027-02-07")).toEqual(["13:00-16:00"]);
  });

  describe("stays unread, with the whole run as before, and the digest names it", () => {
    it.each([
      ["February Schedule", "a run with two of them", "Thu, 12 Feb 2026 - Wed, 31 Mar 2027"],
      ["August Schedule", "a run without one", "Tue, 01 Dec - Sun, 31 Jan 2027"],
      ["January & March 2027 Sessions", "months apart", "Thu, 12 Feb 2026 - Wed, 31 Mar 2027"],
      ["December 2026 & January 2027 Sessions", "two years", "Tue, 01 Dec - Sun, 31 Jan 2027"],
      ["January 2027 Holiday Sessions", "another word", "Tue, 01 Dec - Sun, 31 Jan 2027"],
      ["Jan/Feb 2027 Weekend Classes", "another sign", "Tue, 01 Dec - Sun, 28 Feb 2027"],
    ])("%s: %s", (heading, _, run) => {
      const below = `${heading}\nTuesdays : 7PM - 9PM`;
      const alone = parseOccurrenceText(below, run, "sistic")!;
      expect(alone.occurrences).toBeUndefined();
      expect(alone.weekdays).toEqual([2]);
      const digest = `"${heading}" cannot be read, so the other lines hold for the whole run`;
      expect(drainStructureWarnings().map(({ detail }) => detail)).toEqual([digest]);

      // It was passed over as a note, and its weekdays were those of the month above it.
      const second = parseOccurrenceText(
        `December 2026 Schedule\nSaturdays : 9AM - 12PM\n${below}`,
        run,
        "sistic",
      )!;
      expect(second.occurrences).toBeUndefined();
      expect(second.weekdays).toEqual([2, 6]);
      expect(drainStructureWarnings().map(({ detail }) => detail)).toEqual([digest]);
    });

    // lite_botanicalblueprintws0126: the weekdays above it are not of that month.
    it("a month below the first weekdays", () => {
      const notes = "Every Saturday : 11AM - 1PM\nJune Schedule\nEvery Friday : 2PM - 4PM";
      parseOccurrenceText(notes, "Sat, 07 Mar - Sun, 27 Jun 2027", "sistic");
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({ detail: expect.stringContaining('"June Schedule" cannot') }),
      ]);
    });

    it("but not a month beside no weekday", () => {
      parseOccurrenceText("December 2026\nSee the website for the hours", "Daily", "sistic");
      expect(drainStructureWarnings()).toEqual([]);
    });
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
      ["a remark on the line itself", "Sundays : 1PM - 4PM (except 10 Jan)", [0, 6]],
      ["a month that is not in the run", "June Schedule\nSundays : 1PM - 4PM", [0, 6]],
      ["a month of classes", "February 2027 Classes\nSundays : 1PM - 4PM", [0, 6]],
      ["a remark beside the day", "Sundays (Beginner) : 1PM - 4PM", [0, 6]],
      ["the time on the line above", "1PM - 4PM\nSundays", [6]],
      ["another word beside the time on the next line", "Sundays\n1PM - 4PM (Beginner)", [0, 6]],
      ["the time two lines below", "Sundays\nPottery\n1PM - 4PM", [6]],
      ["weekends", "Weekends (Beginner) : 1PM - 4PM", [6]],
      ["a time of day", "3PM (Advanced)", [6]],
      ["a period", "11 Jan - 20 Jan 2027\nSundays : 1PM - 4PM", [0, 6]],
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

// The run is Friday to Sunday, three weeks. One Sunday has hours of its own.
describe("another line beside weekdays and a date (#797)", () => {
  const RUN = "Fri, 08 Jan - Sun, 24 Jan 2027";
  const SCHEDULE = "Sat & Sun: 3pm - 5pm\nSun, 17 Jan 2027: 11am - 1pm";
  const DATED = ["2027-01-17 11:00-null"];
  const ALL = [
    "2027-01-09 15:00-17:00",
    "2027-01-10 15:00-17:00",
    "2027-01-16 15:00-17:00",
    "2027-01-17 11:00-13:00",
    "2027-01-23 15:00-17:00",
    "2027-01-24 15:00-17:00",
  ];
  const digest = (notes: string) => {
    parseOccurrenceText(notes, RUN, "sistic");
    return drainStructureWarnings();
  };
  const unread = (line: string, weekly = "Sat & Sun: 3pm - 5pm") => [
    expect.objectContaining({
      source: "sistic",
      detail: `no show was read for "${weekly}" beside "${line}", which cannot be read`,
      kind: "unwritten",
      count: 1,
    }),
  ];

  it.each([
    "Doors open an hour before",
    "Doors open 30 mins before the show",
    "Doors will open half an hour before the performance starts",
    "Doors open early.",
    "Please arrive 15 minutes early",
    "Please be seated at least 10 minutes before the concert",
    "Duration: 1.5 hours (no intermission)",
    "Duration: approx. 1 hour 30 minutes, including a 20-minute interval",
    "Running time about 90 - 100 minutes",
    "Ages 7 - 12",
    "Recommended for ages 6+",
    "For children aged 3 and above",
    "Suitable for children below 12 years old",
    "No admission for children under 6",
    "Rated NC16",
    "Advisory 16 (Some Mature Content)",
    "Rated PG13",
    "R21",
    "Rating: PG",
    "Rating: G",
    "Advisory 18",
    "M18",
    "Latecomers may not be admitted",
    "Latecomers will not be admitted",
    "No re-entry",
    "Free seating. Admission is free",
    "Free admission",
    "Tickets from $25.50",
    "Tickets: $25, S$ 30 & $45",
    "Strictly no refunds or exchanges",
    "Performed in Mandarin with English surtitles",
    "Presented in English",
    "Conducted in Tamil with English subtitles",
    "Language: English & Malay",
    "No photography or video recording",
    "No videography, no audio recording",
    "No intermission<br>Doors open early",
  ])("has every show above '%s'", (line) => {
    const notes = `<p>${SCHEDULE.replace(/\n/, "<br>")}<br><br>${line}</p>`;
    expect(sessionsOf(notes, RUN)).toEqual(ALL);
    expect(parseMultiSessionNotes(notes, RUN)).toMatchObject({
      date: "2027-01-09",
      start: "15:00",
      endDate: "2027-01-24",
    });
    expect(digest(notes)).toEqual([]);
  });

  // Most of these take a show away or say when one is, and no list of words has them all. So a
  // line is passed over only when all of it is known.
  it.each([
    "No show on 14 Feb",
    "Closed on Mondays",
    "Except public holidays",
    "Excluding CNY",
    "Not applicable during CNY",
    "Rest on Thaipusam",
    "Not on P.H.",
    "Shut for maintenance",
    "Closes for the festive season",
    "Temporarily unavailable",
    "Will not take place during the festival",
    "The last is cancelled",
    "Blockout applies",
    "Term time only",
    "Selected sessions only",
    "Opening night only",
    "No matinee",
    "Sold out",
    "Subject to change",
    "\u9022\u661f\u671f\u4e00\u4f11\u606f",
    "Doors open at 2pm",
    "Doors open at half past seven",
    "Doors 19 hours",
    "Starts at 19 hrs",
    "Entry from 14 hrs",
    "Last entry 1630hrs",
    "14 hours",
    "Doors open early on the last day",
    "Doors open an hour before, no show in the rain",
    "No intermission except on PH",
    "Duration: 2 hours, 8pm",
    "Break over 14 & 15",
    "Rest ages 14",
    "Pages 7 - 12",
    "Ages 14, 15",
    "Not for children under 6",
    "M14",
    "No admission",
    "Tickets from $14 Feb",
    "Free admission on 14",
    "Language: 14",
    "Venue: Hall 5",
    "Box office",
    "Gallery shop",
  ])("has the date alone beside '%s', and the digest says so", (line) => {
    const notes = `${SCHEDULE}\n${line}`;
    expect(sessionsOf(notes, RUN)).toEqual(DATED);
    expect(digest(notes)).toEqual(unread(line));
  });

  // It can be the heading of what stands below it.
  it.each([
    ["above the schedule", `Box office\n${SCHEDULE}`],
    ["in the schedule", SCHEDULE.replace("\n", "\nBox office\n")],
    ["above more weekdays", `${SCHEDULE}\nBox office\nMon - Fri: 10am - 6pm`],
  ])("has the date alone when the line stands %s", (_, notes) => {
    expect(sessionsOf(notes, RUN)).toEqual(DATED);
    expect(digest(notes)).toEqual(unread("Box office"));
  });

  it.each([
    ["a range", "Fri (15 Jan - 15 Jan 2027): 8pm"],
    ["a date", "Friday (15 January 2027): 8pm"],
  ])("names the line beside %s in brackets too", (_, dated) => {
    const notes = `Sat & Sun: 3pm - 5pm\n${dated}\n\nClosed on Mondays`;
    expect(sessionsOf(notes, RUN)).toEqual(["2027-01-15 20:00-null"]);
    expect(digest(notes)).toEqual(unread("Closed on Mondays"));
  });

  it.each([
    ["the days of the run are not known", SCHEDULE, "January 2027", "Sat & Sun: 3pm - 5pm"],
    ["a month stands below them", `Fri: 8pm\nJanuary 2027 Schedule\n${SCHEDULE}`, RUN, "Fri: 8pm"],
  ])("names the weekdays when %s", (_, notes, eventDate, weekly) => {
    parseOccurrenceText(notes, eventDate, "sistic");
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ detail: `no show was read for "${weekly}" beside a date` }),
    ]);
  });

  // The line itself has more in it than weekdays and times.
  it.each([
    "Sat & Sun: 3pm - 5pm. Doors open an hour before",
    "Sundays (Beginner) : 1PM - 4PM",
    "Every Sat 3pm, may change",
    "Opening hours: 10am - 6pm (closed on Mondays)",
    "Daily 10am - 6pm, last entry 5pm",
    "10am - 6pm (last entry 5pm)",
  ])("names '%s' beside a date", (line) => {
    const notes = `${line}\nSun, 17 Jan 2027: 11am`;
    expect(sessionsOf(notes, RUN)).toEqual(DATED);
    expect(digest(notes)).toEqual([
      expect.objectContaining({ detail: `no show was read for "${line}", which cannot be read` }),
    ]);
  });

  it.each([
    "Sat, 16 Jan 2027: 3pm (Relaxed performance)",
    "Saturday (16Jan) : 3PM - 5PM",
    "Saturday special: a free drink",
    "Doors open Sat 7pm",
  ])("does not take '%s' for weekdays without a show", (line) => {
    expect(digest(`Sun, 17 Jan 2027: 11am\n${line}`)).toEqual([]);
  });

  it("names the second Saturday of a month", () => {
    const second = "Every 2nd Sat: 2pm - 3pm";
    const notes = `${second}\nSun, 17 Jan 2027: 11am\nClosed on Mondays`;
    expect(digest(notes)).toEqual(unread("Closed on Mondays", second));
  });

  it("names a period in the notes", () => {
    const period = "Fri, 8 Jan - Sun, 10 Jan 2027";
    expect(digest(`${SCHEDULE}\n${period}\nFri: 8pm`)).toEqual(unread(period));
  });

  it("says nothing of a line beside dates alone, or without a source", () => {
    expect(digest("Sun, 17 Jan 2027: 11am - 1pm\nClosed on Mondays")).toEqual([]);
    parseOccurrenceText(`${SCHEDULE}\nClosed on Mondays`, RUN);
    expect(drainStructureWarnings()).toEqual([]);
  });

  describe("the hours of every day", () => {
    const DATE = "Sun, 17 Jan 2027: 11am - 8pm";
    const days = Array.from({ length: 17 }, (_, i) => `2027-01-${String(i + 8).padStart(2, "0")}`);
    const everyDay = days.map((d) => `${d} ${d.endsWith("17") ? "11:00-20:00" : "10:00-18:00"}`);

    it.each([
      `Opening hours: 10am - 6pm\n${DATE}`,
      `Operating Hours 10am - 6pm\n${DATE}`,
      `Daily Opening Hours: 10am - 6pm\n${DATE}`,
      `Daily: 10am - 6pm\n${DATE}`,
      `Every day, 10am - 6pm\n${DATE}`,
      `Open daily 10am - 6pm\n${DATE}`,
      `10am - 6pm daily\n${DATE}`,
      `\n10am - 6pm\n${DATE}`,
      `Opening hours: 10am - 6pm\n${DATE}\nNo intermission`,
      "10am - 6pm\nSun (17 Jan 2027): 11am - 8pm",
    ])("are those of the run, and a date keeps its own: %j", (notes) => {
      expect(sessionsOf(notes, RUN)).toEqual(everyDay);
      expect(parseMultiSessionNotes(notes, RUN)).toMatchObject({
        date: "2027-01-08",
        start: "10:00",
        endDate: "2027-01-24",
      });
    });

    // Nothing says if they are those of every day or of the dates below. An exhibition is open
    // for hours, and a show is not.
    describe("times alone on the first line", () => {
      const MARCH = "Fri, 05 Mar - Sun, 28 Mar 2027";
      const TWO = "Fri, 12 Mar 2027: 7.30pm\nSat, 13 Mar 2027: 3pm";
      const starts = (notes: string) => sessionsOf(notes, MARCH)!.map((show) => show.slice(5, 16));

      it.each([
        ["8pm", "Sat, 13 Mar 2027: 3pm", ["03-13 15:00"]],
        ["3pm & 8pm", "Sat, 13 Mar 2027: 11am", ["03-13 11:00"]],
        ["\n8pm", "Wed (10 Mar, 17 Mar): 3pm", ["03-10 15:00", "03-17 15:00"]],
        ["7.30pm", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["7.30pm - 9.30pm", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["2pm - 5.59pm", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["8pm - 1am", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["10am - 2pm & 3pm - 7pm", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["25pm - 30pm", TWO, ["03-12 19:30", "03-13 15:00"]],
        ["7.30pm (doors open at 7pm)", TWO, ["03-12 19:30", "03-13 15:00"]],
      ])("are not '%s', and the digest says so", (times, dates, shows) => {
        const notes = `${times}\n${dates}`;
        expect(starts(notes)).toEqual(shows);
        parseOccurrenceText(notes, MARCH, "sistic");
        expect(drainStructureWarnings()).toEqual([
          expect.objectContaining({
            detail: `no show was read for "${times.trim()}", which cannot be read`,
          }),
        ]);
      });

      it.each([
        "10am - 6pm",
        "2pm - 6pm",
        "Opening hours: 10am - 6pm",
        "Daily: 8pm",
        "7.30pm - 9.30pm daily",
        "Every day, 3pm & 8pm",
      ])("are '%s'", (times) => {
        const shows = starts(`${times}\nSat, 13 Mar 2027: 11am`);
        expect(new Set(shows.map((show) => show.slice(0, 5))).size).toBe(24);
        expect(shows.filter((show) => show.startsWith("03-13"))).toEqual(["03-13 11:00"]);
      });

      it("are not reported when a date stands beside them", () => {
        parseOccurrenceText("8pm, 12 Mar 2027\nSat, 13 Mar 2027: 3pm", MARCH, "sistic");
        expect(drainStructureWarnings()).toEqual([]);
      });
    });

    it.each([
      ["the hours of something else", `Box office hours: 10am - 6pm\n${DATE}`],
      ["hours with a closed day", `Opening hours: 10am - 6pm (closed on Mondays)\n${DATE}`],
      ["hours under a month", `January 2027 Schedule\nOpening hours: 10am - 6pm\n${DATE}`],
      ["hours beside weekdays", `Opening hours: 10am - 6pm\nSat: 9am - 8pm\n${DATE}`],
    ])("are not %s", (_, notes) => {
      expect(sessionsOf(notes, RUN)!.map((s) => s.slice(0, 16))).toEqual(["2027-01-17 11:00"]);
    });

    // They are the hours of the venue there, or more times of the date above.
    it.each([
      "Opening hours: 10am - 6pm",
      "Operating Hours 10am - 6pm",
      "Daily: 10am - 6pm",
      "Every day, 10am - 6pm",
      "10am - 6pm daily",
    ])("are not '%s' below the dates, and the digest says so", (hours) => {
      const dates = "Fri, 8 Jan 2027: 8pm\nSat, 9 Jan 2027: 8pm\nSat, 16 Jan 2027: 3pm";
      const shows = ["2027-01-08 20:00-null", "2027-01-09 20:00-null", "2027-01-16 15:00-null"];
      for (const notes of [`${dates}\n${hours}`, `${dates}\n${hours}\nNo intermission`]) {
        expect(sessionsOf(notes, RUN)).toEqual(shows);
        expect(digest(notes)).toEqual([
          expect.objectContaining({
            detail: `no show was read for "${hours}", which cannot be read`,
          }),
        ]);
      }
    });

    it("are not times alone below a date, which can be its own", () => {
      const notes = `${DATE}\n12pm - 6pm`;
      expect(sessionsOf(notes, RUN)).toEqual(["2027-01-17 11:00-20:00"]);
      expect(digest(notes)).toEqual([]);
    });

    it("are named when another line cannot be read", () => {
      const notes = `Opening hours: 10am - 6pm\n${DATE}\nClosed on Mondays`;
      expect(sessionsOf(notes, RUN)).toEqual(DATED);
      expect(digest(notes)).toEqual(unread("Closed on Mondays", "Opening hours: 10am - 6pm"));
    });
  });
});
