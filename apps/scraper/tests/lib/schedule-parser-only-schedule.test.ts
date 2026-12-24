import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parseMultiSessionNotes,
  parseRecurringSchedule,
} from "../../src/lib/dates/schedule-parser.js";

// #265, #420, #426: the weekly reading takes the weekday of a date for "every
// Sunday", and the session reading takes the last day of a range for the only
// one. The dates, or the whole week, are read when the text is schedule and
// nothing else. Any other text keeps the reading it had.
const at = (wallClock: string) => {
  vi.useRealTimers();
  vi.useFakeTimers({ now: new Date(`${wallClock}+08:00`), toFake: ["Date"] });
};
afterEach(() => void vi.useRealTimers());

const lines = (...text: string[]) => text.map((t) => `<p>${t}</p>`).join("");

describe("#265: grouped dates with a weekday in front", () => {
  const SAUCE = lines(
    "Sun, 05 Apr &amp; 26 Apr : 2PM - 4PM",
    "Sun, 17 May &amp; 31 May : 2PM - 4PM",
    "Sun, 14 Jun &amp; 28 Jun : 2PM - 4PM",
  );

  it.each([
    ["2026-04-04T12:00", "2026-04-05"],
    ["2026-04-05T03:00", "2026-04-05"],
    ["2026-04-06T10:00", "2026-04-26"],
    ["2026-05-04T10:00", "2026-05-17"],
    ["2026-06-28T03:00", "2026-06-28"],
  ])("at %s the next session is the listed date %s, not the next Sunday", (now, date) => {
    at(now);
    expect(parseMultiSessionNotes(SAUCE, "Sun, 05 Apr - Sun, 28 Jun 2026")).toEqual({
      start: "14:00",
      end: "16:00",
      date,
      endDate: "2026-06-28",
    });
  });

  it("reads the list written on one line", () => {
    at("2026-04-12T12:00");
    expect(
      parseMultiSessionNotes("Sun, 05 Apr & 26 Apr : 2PM - 3PM Sun, 17 May & 31 May : 2PM - 3PM"),
    ).toMatchObject({ start: "14:00", date: "2026-04-26", endDate: "2026-05-31" });
  });

  it("knows the years of a series of many months from its run", () => {
    at("2026-05-01T12:00");
    const notes = lines("Sun, 11 Jan & 8 Mar: 2pm", "Sun, 10 May & 8 Nov: 2pm");
    expect(parseMultiSessionNotes(notes, "Sun, 11 Jan - Sun, 8 Nov 2026")).toMatchObject({
      date: "2026-05-10",
      endDate: "2026-11-08",
    });
  });

  it("knows a year that is left out over New Year from the run", () => {
    at("2026-12-20T12:00");
    const run = "Sun, 27 Dec 2026 - Sun, 10 Jan 2027";
    expect(parseMultiSessionNotes("27 Dec 8pm<br>10 Jan 2027 8pm", run)).toMatchObject({
      date: "2026-12-27",
      endDate: "2027-01-10",
    });
  });

  it("reads a month that is written once for the list", () => {
    at("2026-12-07T12:00");
    expect(parseMultiSessionNotes("Sat, 5 & 19 Dec: 8pm")?.date).toBe("2026-12-19");
  });

  // `end` is written on `endDate`, so it is the last day's (#133). It was that of the day's first
  // session, "as in every other reading", and the event was over before its last show (#845).
  // Once all is over it still starts with the first session of that day.
  it.each(["2026-12-20T12:00", "2026-12-27T03:00", "2026-12-28T03:00"])(
    "ends on the last day, at the end of that day's last session, on %s",
    (now) => {
      at(now);
      const read = parseMultiSessionNotes(
        lines("Sat, 26 Dec: 8pm - 10pm", "Sun, 27 Dec: 10am - 1pm & 2.30pm - 5.30pm"),
      );
      expect(read).toMatchObject({ end: "17:30", endDate: "2026-12-27" });
      const next = now < "2026-12-26" ? ["2026-12-26", "20:00"] : ["2026-12-27", "10:00"];
      expect([read!.date, read!.start]).toEqual(next);
    },
  );

  it("takes the earliest session of a day, in whatever order they are written", () => {
    at("2026-12-20T12:00");
    expect(
      parseMultiSessionNotes(lines("Sun, 27 Dec: 3pm", "Sat, 26 Dec: 8pm", "Sat, 26 Dec: 2pm")),
    ).toEqual({ start: "14:00", end: null, date: "2026-12-26", endDate: "2026-12-27" });
  });

  it("knows the morning a last night ends on", () => {
    at("2026-12-20T12:00");
    expect(parseMultiSessionNotes("Sat, 26 Dec & 2 Jan: 10pm - 2am")).toEqual({
      start: "22:00",
      end: "02:00",
      date: "2026-12-26",
      endDate: "2027-01-02",
      endDay: "2027-01-03",
    });
  });

  it("has no end when the last session writes its start twice", () => {
    at("2026-12-20T12:00");
    expect(parseMultiSessionNotes("Sat, 26 Dec & 2 Jan: 8pm - 8pm")).toMatchObject({ end: null });
  });
});

describe("#426: dated lines", () => {
  const SEASCAPE = lines(
    "Sat, 24 Jan 2026 4:15PM - 6:45PM",
    "Wed, 25 Feb 2026 10AM - 12.30PM",
    "Thu, 26 Feb 2026 7PM - 9.30PM",
  );

  it.each([
    ["2026-01-10T12:00", "2026-01-24", "16:15"],
    ["2026-01-24T03:00", "2026-01-24", "16:15"],
    ["2026-01-25T03:00", "2026-02-25", "10:00"],
    ["2026-02-26T12:00", "2026-02-26", "19:00"],
  ])("Seascape at %s is next on %s at %s", (now, date, start) => {
    at(now);
    expect(parseMultiSessionNotes(SEASCAPE, "Sat, 24 Jan - Thu, 26 Feb 2026")).toEqual({
      start,
      end: "21:30",
      date,
      endDate: "2026-02-26",
    });
  });

  it("reads the lists under a heading for each month", () => {
    at("2027-01-04T12:00");
    const notes = lines(
      "<strong>January 2027 Sessions</strong><br>Sun, 03 Jan 2027 10:00AM - 1PM",
      "Sun, 24 Jan 2027 10:00AM - 1PM",
      "<strong>February 2027 Sessions</strong><br>Sun, 14 Feb 2027 2:30PM - 5:30PM",
    );
    expect(parseMultiSessionNotes(notes)).toEqual({
      start: "10:00",
      end: "17:30",
      date: "2027-01-24",
      endDate: "2027-02-14",
    });
  });

  it("reads one dated line", () => {
    at("2026-01-10T12:00");
    expect(parseMultiSessionNotes("Sat, 24 Jan 2026 4:15PM - 6:45PM")).toMatchObject({
      date: "2026-01-24",
      start: "16:15",
    });
  });

  it("reads every date of a list, not only the one next to the time", () => {
    at("2026-06-01T12:00");
    expect(parseMultiSessionNotes("9 Jun, 16 Jun & 23 Jun 2026 8pm - 10pm")).toEqual({
      start: "20:00",
      end: "22:00",
      date: "2026-06-09",
      endDate: "2026-06-23",
    });
  });

  it("reads a year that is left out when all the dates are in the one written, in order", () => {
    at("2026-12-20T12:00");
    expect(parseMultiSessionNotes("28 Dec 2026, 8pm, 29 Dec, 8pm")).toMatchObject({
      date: "2026-12-28",
      endDate: "2026-12-29",
    });
  });

  it.each([
    ["3 Jan 7pm", "19:00"],
    ["3 Jan 7.30pm", "19:30"],
  ])("a grouped block reads '%s', which has no colon", (line, start) => {
    at("2026-12-29T12:00");
    expect(parseMultiSessionNotes(lines("27 Dec & 28 Dec: 3pm", line))).toMatchObject({
      date: "2027-01-03",
      start,
    });
  });
});

describe("#420: a date range and the hours of each day", () => {
  const WHOLE_RUN = { start: "10:00", end: "18:00", date: "2026-12-19", endDate: "2027-01-31" };

  it.each([
    "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:00AM - 06:00PM",
    "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10.00AM - 06.00PM",
    "<p>Sat, 19 Dec 2026 – Sun, 31 Jan 2027, 10am – 6pm</p>",
    "Sat, 19 Dec - Sun, 31 Jan 2027: 10am to 6pm.",
    "Sat, 19 Dec 2026 - Sun, 31 Jan 2027\n10am - 6pm",
    "Saturday, 19 December 2026 to Sunday, 31 January 2027 10am - 6pm",
    "19 Dec 2026 - 31 Jan 2027, 10am - 6pm",
  ])("'%s' is the whole run, before, during and after it", (text) => {
    for (const now of [
      "2026-12-01T12:00",
      "2026-12-20T03:00",
      "2027-01-31T03:00",
      "2027-02-03T12:00",
    ]) {
      at(now);
      expect(parseMultiSessionNotes(text), now).toEqual(WHOLE_RUN);
    }
  });

  it.each(["27-28  May 2027\n8.00 am - 5:10 pm", "Thu, 27 - Fri, 28 May 2027, 8am - 5:10pm"])(
    "'%s' writes the month once",
    (text) => {
      at("2026-12-23T12:00");
      expect(parseMultiSessionNotes(text)).toEqual({
        start: "08:00",
        end: "17:10",
        date: "2027-05-27",
        endDate: "2027-05-28",
      });
    },
  );

  it("needs no closing time", () => {
    at("2026-12-22T12:00");
    expect(parseMultiSessionNotes("19 Dec 2026 - 31 Jan 2027, 10am")).toEqual({
      ...WHOLE_RUN,
      end: null,
    });
  });

  it("can be longer than a year", () => {
    at("2026-12-22T12:00");
    const run = "Sat, 11 Oct 2025 - Thu, 31 Dec 2026 10:00AM - 06:00PM";
    expect(parseMultiSessionNotes(run)).toMatchObject({
      date: "2025-10-11",
      endDate: "2026-12-31",
    });
  });

  it("is one night when it ends the next morning", () => {
    at("2026-12-22T12:00");
    const night = "Thu, 31 Dec 2026 - Fri, 1 Jan 2027, 10pm - 2am";
    expect(parseMultiSessionNotes(night)).toMatchObject({
      date: "2026-12-31",
      endDay: "2027-01-01",
    });
  });

  it("knows the morning the last night ends on", () => {
    at("2026-12-22T12:00");
    expect(parseMultiSessionNotes("19 Dec 2026 - 31 Jan 2027, 6pm - 2am")).toMatchObject({
      endDate: "2027-01-31",
      endDay: "2027-02-01",
    });
  });
});

describe("#426: the days of a week", () => {
  it.each([
    ["Every Monday to Sunday, 7am to 7.30am", "07:00", "07:30"],
    ["Monday to Sunday: 10am - 6pm", "10:00", "18:00"],
    ["Tue to Sun 10.30AM - 6PM", "10:30", "18:00"],
    ["Tue – Sun 10.30AM - 6PM", "10:30", "18:00"],
    ["Mon - Fri 9.30AM - 6PM, Sat: 10AM - 2PM", "09:30", "18:00"],
    ["Mon–Thu: 10am - 7pm", "10:00", "19:00"],
    ["Mon - Thu &amp; Sat 8pm", "20:00", null],
    ["Wed: 11am - 11am", "11:00", null],
  ])("on a Wednesday '%s' is today, %s - %s", (line, start, end) => {
    at("2026-12-23T12:00");
    const today = { start, end, date: "2026-12-23", endDate: null };
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toEqual(today);
    expect(parseMultiSessionNotes(`<p>${line}</p>`)).toEqual(today);
  });

  it("takes the earliest session of a day", () => {
    at("2026-12-23T12:00");
    expect(parseRecurringSchedule("Sat 3pm, Sat & Sun: 10.15am - 12pm")).toMatchObject({
      start: "10:15",
      date: "2026-12-26",
    });
  });

  it("gives each day its own hours", () => {
    const notes = lines(
      "Tue - Fri: 7.30pm, Sat &amp; Sun: 3pm - 5pm",
      "Mon: 10am (last admission: 9am)",
    );
    for (const [now, date, start, end] of [
      ["2026-12-25T12:00", "2026-12-25", "19:30", null],
      ["2026-12-26T12:00", "2026-12-26", "15:00", "17:00"],
      ["2026-12-28T03:00", "2026-12-28", "10:00", null],
    ] as const) {
      at(now);
      expect(parseRecurringSchedule(notes), now).toEqual({ start, end, date, endDate: null });
    }
  });
});

// Each line here says one thing more than its dates or its days, and with it the
// reading it had is the right one, or no reading is certain.
describe("a text that is not only schedule keeps the reading it had", () => {
  it.each([
    // Weekly between two dates.
    ["2026-12-23T12:00", "Every Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:00AM", "2026-12-26"],
    ["2026-12-23T12:00", "Sat, 5 Dec 2026 - 31 Jan 2027, 10:30am", "2026-12-26"],
    ["2026-12-23T12:00", "5 Dec 2026 - Sun, 31 Jan 2027, 10:30am", "2026-12-27"],
    // From a Saturday to a Saturday: every Saturday, or every day.
    ["2026-12-22T12:00", "Sat, 5 Dec 2026 - Sat, 30 Jan 2027: 10am - 11am", "2026-12-26"],
    ["2026-12-22T12:00", "Sat, 5 Dec 2026 - Sat, 30 Jan 2027 10:00am - 11:00am", "2026-12-26"],
    ["2026-12-22T12:00", "5 Dec 2026 - 30 Jan 2027, 10am - 11am", "2027-01-30"],
    ["2026-12-23T12:00", "Sat & Sun, 5 Dec 2026 - 31 Jan 2027, 10:30AM - 6PM", "2026-12-26"],
    ["2026-12-23T12:00", "Mon - Fri, 1 Dec 2026 - 30 Jan 2027, 9:30AM - 5PM", "2026-12-23"],
    [
      "2026-12-23T12:00",
      "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:00AM - 6PM, weekends only",
      "2026-12-26",
    ],
    ["2026-12-23T12:00", "Saturdays, 5 Dec & 12 Dec: 10am", "2026-12-26"],
    ["2026-12-23T12:00", "Sat, 5 Dec: 10am, and every Saturday after", "2026-12-26"],
    ["2026-12-22T12:00", "Sat & Sun, 9 & 10 Jan: 10am", "2026-12-26"],
    ["2026-12-22T12:00", "Suns, 27 Dec & 10 Jan: 10am", "2026-12-27"],
    // The weekday is not that of its date: one of the two is a typo.
    ["2026-12-23T12:00", "Sat, 27 Dec & 3 Jan: 8pm", "2026-12-26"],
    ["2026-12-23T12:00", "Sat, 6 Dec & 12 Dec: 8pm", "2026-12-26"],
    ["2026-12-23T12:00", "Sat, 21 Dec 2026 - Sun, 31 Jan 2027 10:00AM - 6PM", "2026-12-26"],
    // 5 Jan 2027 is a Tuesday. The last Wednesday of that date was in 2022.
    ["2027-01-10T12:00", "Wed, 5 Jan - Sun, 31 Jan 2027: 10am", "2027-01-10"],
    // Not from 30 Jan to 5 Jan.
    ["2026-12-23T12:00", "30 - 5 Jan 2027, 8pm", "2027-01-05"],
    ["2026-12-23T12:00", "Sat, 5 Nov & 5 Dec 2026: 2pm", "2026-12-26"],
    // The dates name the run, and the weekly lines its days.
    [
      "2026-12-23T12:00",
      lines("27 Dec 2026 - 31 Jan 2027", "Tue to Sun 10.30AM - 6PM"),
      "2026-12-27",
    ],
    [
      "2026-12-23T12:00",
      lines("Sat, 5 Dec 2026 - Sat, 30 Jan 2027", "Sat, 5 Dec 2026 8:30pm"),
      "2026-12-26",
    ],
    // Closed days, and the hours of something else.
    ["2026-12-22T12:00", "Mon - Sun: 10am - 10pm (closed on Tuesdays)", "2026-12-23"],
    ["2026-12-22T12:00", lines("Mon - Sun: 10am - 10pm", "Closed on Tuesdays"), "2026-12-23"],
    [
      "2026-12-23T12:00",
      lines("Box office", "Mon to Sun 9am - 5pm", "Show", "Sat: 8pm"),
      "2026-12-26",
    ],
    // 28 Dec is not the first Monday.
    ["2026-12-28T12:00", "Sun: 2pm, 1st Mon: 3pm", "2027-01-03"],
  ])("at %s '%s' is still %s", (now, notes, date) => {
    at(now);
    expect(parseMultiSessionNotes(notes)?.date).toBe(date);
  });

  // 27 Dec is in 2026 when the list is in order, and in 2027 when its one year is that of
  // every date.
  it.each([
    ["2027-01-05T03:00", "27 Dec 8pm<br>10 Jan 2027 8pm", "2027-01-10", "2027-01-10"],
    ["2027-01-12T03:00", "27 Dec 8pm<br>10 Jan 2027 8pm", "2027-01-10", "2027-01-10"],
    ["2026-12-20T03:00", "27 Dec & 10 Jan 2027, 8pm", "2027-01-10", "2027-01-10"],
    ["2026-12-20T03:00", "27 Dec 8pm<br>10 Jan 2028 8pm", "2028-01-10", "2028-01-10"],
    ["2027-02-01T03:00", "28 Dec 2026, 8pm, 29 Dec, 8pm", "2026-12-28", "2026-12-28"],
    ["2027-01-27T03:00", "7 Jan 2027 8pm<br>22 Dec 8pm", "2027-01-07", "2027-01-07"],
    ["2026-07-15T12:00", "12 Aug 2027 8pm, 19 Aug 8pm", "2027-08-12", "2027-08-12"],
    ["2027-01-01T03:00", "Thu, 24 Dec 2026 & 31 Dec: 8pm<br>Fri, 1 Jan: 8pm", "2027-01-01", null],
    // November is eight months off, before or after.
    ["2027-03-01T03:00", "10 Mar 2027 8pm<br>5 Nov 8pm", "2027-03-10", "2027-03-10"],
    // No year at all. 31 Dec was three weeks ago, or is eleven months ahead.
    ["2027-01-21T03:00", "14 Jan & 21 Jan: 10am & 31 Dec: 10am", "2027-01-21", "2027-01-21"],
    ["2027-01-01T03:00", "31 Dec: 10pm<br>Fri, 1 Jan: 8pm", "2027-01-01", null],
  ])("at %s '%s' leaves a year open and is still %s", (now, notes, date, endDate) => {
    at(now);
    expect(parseMultiSessionNotes(notes)).toMatchObject({ date, endDate });
  });

  it.each([
    // Two years long: 19 Aug is in it twice.
    [
      "12 Aug 2027 8pm, 19 Aug 8pm",
      "Thu, 1 Jan 2026 - Fri, 31 Dec 2027",
      "2027-08-12",
      "2027-08-12",
    ],
    // The list is not in it.
    ["31 Dec: 10pm<br>Fri, 1 Jan: 8pm", "Fri, 1 Jan 2027 - Sun, 31 Jan 2027", "2026-07-17", null],
    [
      "20 Oct & 10 Mar 2027, 8pm",
      "Wed, 10 Mar 2027 - Wed, 20 Oct 2027",
      "2027-03-10",
      "2027-03-10",
    ],
  ])("'%s' is not certain from the run '%s' and is still %s", (notes, run, date, endDate) => {
    at("2026-07-15T12:00");
    expect(parseMultiSessionNotes(notes, run)).toMatchObject({ date, endDate });
  });

  it.each([
    ["Sat, 9 Jan: 9:75pm - 10pm", "2026-12-26"],
    ["Sat, 19 Dec 2026 - Sun, 31 Jan 2027 9:75pm - 10pm", "2026-12-26"],
  ])("'%s' has a time that is none", (notes, date) => {
    at("2026-12-23T12:00");
    expect(parseMultiSessionNotes(notes)).toMatchObject({ date, start: "22:00" });
  });

  // A number before a colon can be a label, and a time can be no time of day.
  it.each([
    ["Sat 19:10am - 5pm", "10:00"],
    ["Sat, 26 Dec: 13.30PM", "13:30"],
    ["Saturdays: 9:75pm - 10pm", "22:00"],
  ])("'%s' keeps its start %s", (notes, start) => {
    at("2026-12-23T12:00");
    expect(parseRecurringSchedule(notes)).toMatchObject({ date: "2026-12-26", start });
  });

  it.each(["26 Dec 8pm", "Sat, 26 Dec 10am"])("'%s' is still not read here", (notes) => {
    at("2026-12-23T12:00");
    expect(parseMultiSessionNotes(notes)).toBeNull();
  });
});
