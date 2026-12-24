/**
 * "Tue - Fri (20 Apr - 23 Apr 2027): 8pm" (#751): the range in brackets says when the weekdays
 * hold. It was read as its first day alone, and the "Sat: 4pm & 8pm" beside it not at all.
 *
 * `[title of show]` (sistic title0426) is the one event seen to write this. Its notes are here
 * with the dates of a year later. Without a range, "Sun (18 Apr 2027): 3pm" lost its second time
 * and the lines beside it (#764).
 */
import { DateTime } from "luxon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";

const TODAY = "2026-12-24";
const RUN = "Wed, 14 Apr - Sat, 24 Apr 2027";
const TITLE_OF_SHOW =
  "<p>Preview (14 Apr 2027): 8pm<br>Thu &amp; Fri (15 Apr - 16 Apr 2027): 8pm&nbsp;<br>" +
  "Sat: 4pm &amp; 8pm&nbsp;<br>Sun (18 Apr 2027): 3pm<br>Tue - Fri (20 Apr - 23 Apr 2027): 8pm</p>";

const showsOf = (notes: string, eventDate: string) =>
  parseOccurrenceText(notes, eventDate)?.occurrences?.map((o) =>
    [o.date, o.start_time, o.end_time].filter(Boolean).join(" "),
  );

/** The last day of "Wed, 14 Apr - Sat, 24 Apr 2027". */
const lastDayOf = (run: string) =>
  DateTime.fromFormat(
    /\d+ \w{3}\w* \d{4}$/.exec(run)?.[0].replace("April", "Apr") ?? "",
    "d LLL yyyy",
    { locale: "en" },
  ).toISODate() ?? "";

/** The sessions are `shows`. The event starts with the next of them, and ends with its run. */
function expectShows(notes: string, eventDate: string, shows: string[]) {
  expect(showsOf(notes, eventDate)).toEqual(shows);
  const next = shows.find((show) => show >= TODAY) ?? shows.at(-1)!;
  const read = parseMultiSessionNotes(notes, eventDate);
  expect(`${read?.date} ${read?.start}`).toBe(next.slice(0, 16));
  const lastShow = shows.at(-1)!.slice(0, 10);
  const lastDay = eventDate === notes ? "" : lastDayOf(eventDate);
  expect(read?.endDate).toBe(lastDay > lastShow ? lastDay : lastShow);
}
const april = (time: string, ...days: number[]) => days.map((day) => `2027-04-${day} ${time}`);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T03:00:00+08:00`), toFake: ["Date"] });
  resetStructureWarnings();
});
afterEach(() => vi.useRealTimers());

describe("weekdays with a range of dates in brackets", () => {
  const all = [
    ...april("20:00", 14, 15, 16),
    "2027-04-17 16:00",
    "2027-04-17 20:00",
    "2027-04-18 15:00",
    ...april("20:00", 20, 21, 22, 23),
    "2027-04-24 16:00",
    "2027-04-24 20:00",
  ];

  it("has every show of the run, the Saturdays that name no date too", () => {
    expectShows(TITLE_OF_SHOW, RUN, all);
  });

  it("has them when the months are written in full", () => {
    const notes = TITLE_OF_SHOW.replaceAll("Apr", "April");
    expectShows(notes, RUN, all);
    expectShows(notes, RUN.replaceAll("Apr", "April"), all);
  });

  it("starts with the next show once the run has begun", () => {
    vi.setSystemTime(new Date("2027-04-19T03:00:00+08:00"));
    expect(parseMultiSessionNotes(TITLE_OF_SHOW, RUN)).toMatchObject({
      date: "2027-04-20",
      start: "20:00",
      endDate: "2027-04-24",
    });
  });

  it.each<[string, string, string[]]>([
    ["one weekday", "Thu (15 Apr - 22 Apr 2027): 8pm", april("20:00", 15, 22)],
    ["one day", "Thu (15 Apr - 15 Apr 2027): 8pm", april("20:00", 15)],
    ["no year", "Thu & Fri (15 Apr - 16 Apr): 8pm", april("20:00", 15, 16)],
    ["a year at both ends", "Fri (16 Apr 2027 - 23 Apr 2027): 8pm", april("20:00", 16, 23)],
    ["the month once", "Tue to Thu (20 - 22 Apr 2027): 8pm", april("20:00", 20, 21, 22)],
    ["long names", "Every Friday (16 April to 23 April 2027) : 8pm", april("20:00", 16, 23)],
    [
      "the weekday of each end",
      "Thu & Fri (Thu, 15 Apr - Fri, 16 Apr 2027): 8pm",
      april("20:00", 15, 16),
    ],
    [
      "two sessions a day",
      "Sat & Sun (17 Apr - 18 Apr 2027): 10am - 12pm & 2pm - 4pm",
      [17, 18].flatMap((day) => [`2027-04-${day} 10:00 12:00`, `2027-04-${day} 14:00 16:00`]),
    ],
    [
      "the last admission beside the hours",
      "Sat & Sun (17 Apr - 18 Apr 2027): 10am - 7pm (last admission: 6pm)",
      ["2027-04-17 10:00 19:00", "2027-04-18 10:00 19:00"],
    ],
    // The 20th is a Tuesday, and no Sunday follows before the 23rd.
    [
      "weekdays that go on after the range",
      "Tue - Sun (20 Apr - 23 Apr 2027): 8pm",
      april("20:00", 20, 21, 22, 23),
    ],
    // The 15th is a Thursday: the first day of the range is no show.
    ["a first day without a show", "Fri & Sat (15 Apr - 17 Apr 2027): 8pm", april("20:00", 16, 17)],
  ])("reads %s", (_, notes, shows) => {
    expectShows(notes, RUN, shows);
  });

  it.each(["31 Dec - 9 Jan 2027", "31 Dec - 9 Jan", "31 Dec 2026 - 9 Jan"])(
    "goes over the end of the year: '%s'",
    (range) => {
      const notes = `Thu - Sat (${range}): 8pm`;
      const shows = ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-07", "2027-01-08"];
      expectShows(
        notes,
        "Thu, 31 Dec - Sat, 9 Jan 2027",
        [...shows, "2027-01-09"].map((day) => `${day} 20:00`),
      );
    },
  );

  it("goes over the end of the year for more than half a year when the run does", () => {
    const shows = showsOf("Sat (5 Sep - 27 Mar 2027): 2pm", "Sat, 5 Sep - Sat, 27 Mar 2027")!;
    expect(shows).toHaveLength(30);
    expect([shows[0], shows.at(-1)]).toEqual(["2026-09-05 14:00", "2027-03-27 14:00"]);
  });

  it("takes the year that is written in a run of years", () => {
    const run = "Wed, 30 Nov 2022 - Fri, 31 Dec 2027";
    expectShows("Thu & Fri (15 Apr - 16 Apr 2027): 8pm", run, april("20:00", 15, 16));
  });

  it("has the weekdays of the range that the run leaves", () => {
    expectShows("Tue - Fri (13 Apr - 16 Apr 2027): 8pm", RUN, april("20:00", 14, 15, 16));
  });

  it("has no show outside the run", () => {
    expectShows("Thu - Sat (8 Apr - 1 May 2027): 8pm", RUN, april("20:00", 15, 16, 17, 22, 23, 24));
  });

  it("reads the text of a source that writes the run and its hours in one", () => {
    const notes =
      "Thu & Fri (Thu, 15 Apr - Fri, 16 Apr 2027): 8pm\nTue - Fri (Tue, 20 Apr - Fri, 23 Apr 2027): 8pm";
    expectShows(notes, notes, april("20:00", 15, 16, 20, 21, 22, 23));
  });

  it("gives the other dates of a text without a run the year they are written with", () => {
    const notes = "Thu & Fri (16 Apr - 17 Apr 2026): 8pm\nSun (19 Apr 2026): 3pm";
    expectShows(notes, "", ["2026-04-16 20:00", "2026-04-17 20:00", "2026-04-19 15:00"]);
  });
});

describe("the lines beside a range in brackets", () => {
  const RANGE = "Fri & Sat (16 Apr - 17 Apr 2027): 8pm";

  it("does not add the weekly hours to a day of the range", () => {
    const shows = [...april("20:00", 16, 17), "2027-04-24 16:00"];
    expectShows(`${RANGE}\nSat: 4pm`, RUN, shows);
  });

  it("adds the hours of a date in the range, each show once", () => {
    const shows = ["2027-04-16 20:00", "2027-04-17 15:00", "2027-04-17 20:00"];
    expectShows(`${RANGE}\nSat (17 Apr 2027): 3pm\nSat, 17 Apr 2027: 8pm`, RUN, shows);
  });

  it("has a list of dates in brackets as before", () => {
    const shows = [...april("20:00", 14, 16, 17), "2027-04-21 20:00"];
    expectShows(`Wed (14 Apr, 21 Apr): 8pm\n${RANGE}`, RUN, shows);
  });

  it("has the weekdays of a month under its heading", () => {
    const shows = [...april("20:00", 16, 17), "2027-04-18 15:00", "2027-04-24 16:00"];
    expectShows(
      `April 2027 Schedule\nSaturdays : 4pm\n${RANGE}\nSun (18 Apr - 18 Apr 2027): 3pm`,
      "Wed, 14 Apr - Mon, 31 May 2027",
      shows,
    );
  });

  // The 14th is a Wednesday. The last 14 April on a Thursday was that of 2022.
  it("takes the year of the run from the listing when its weekday is misspelled", () => {
    const [run, listed] = ["Thu, 14 Apr - Sat, 24 Apr 2027", { startDate: "2027-04-14" }];
    const notes = "Fri & Sat (9 Apr - 17 Apr 2027): 8pm\nSun: 3pm";
    const read = parseOccurrenceText(notes, run, undefined, listed)!;
    expect(read.occurrences!.map((o) => o.date)).toEqual([
      "2027-04-16",
      "2027-04-17",
      "2027-04-18",
    ]);
    expect(parseMultiSessionNotes(notes, run, undefined, listed)?.date).toBe("2027-04-16");
  });

  // The run of `event_date` comes first: the listing can have another one.
  it.each([
    ["Daily", { startDate: "2027-04-14", endDate: "2027-04-24" }],
    [RUN, { startDate: "2027-04-01", endDate: "2027-05-31" }],
  ])("has the weekdays of a run '%s'", (eventDate, listed) => {
    const shows = [...april("20:00", 16, 17), "2027-04-24 16:00"];
    const read = parseOccurrenceText(`${RANGE}\nSat: 4pm`, eventDate, undefined, listed);
    expect(read?.occurrences?.map((o) => `${o.date} ${o.start_time}`)).toEqual(shows);
    expect(parseMultiSessionNotes(`${RANGE}\nSat: 4pm`, eventDate, undefined, listed)).toEqual(
      expect.objectContaining({ date: "2027-04-16", start: "20:00", endDate: "2027-04-24" }),
    );
  });

  it("has a date in brackets below a line that is no schedule", () => {
    const notes = `${RANGE}\nDoors open an hour before\nSun (18 Apr 2027): 3pm`;
    expect(showsOf(notes, RUN)).toEqual([...april("20:00", 16, 17), "2027-04-18 15:00"]);
  });

  // What is read is not all, so it says nothing of the end: an event was dropped after the 17th.
  it.each([
    ["the weekdays of a run that is not known", `${RANGE}\nSat: 4pm`, "Daily"],
    ["a line that is not read", `${RANGE}\nSat: 4pm\nDoors open at 7pm`, RUN],
    [
      "the opening of the box office",
      `${RANGE}\nBox office opens on Thu, 15 April 2027: 10am`,
      RUN,
    ],
  ])("leaves the start and the end to the older reading beside %s", (_, notes, eventDate) => {
    expect(showsOf(notes, eventDate)).toEqual(april("20:00", 16, 17));
    expect(parseMultiSessionNotes(notes, eventDate)?.endDate).toBeNull();
  });
});

describe("dates in brackets without a range", () => {
  const sunday = ["2027-04-18 15:00", "2027-04-18 20:00"];

  it.each<[string, string, string[]]>([
    [
      "every time of each date",
      "Wed (14 Apr, 21 Apr): 3pm & 8pm",
      [14, 21].flatMap((day) => [`2027-04-${day} 15:00`, `2027-04-${day} 20:00`]),
    ],
    [
      "every time with its end",
      "Sat & Sun (17 Apr, 18 Apr 2027): 10am - 12pm & 2pm - 4pm",
      [17, 18].flatMap((day) => [`2027-04-${day} 10:00 12:00`, `2027-04-${day} 14:00 16:00`]),
    ],
    ["a month in full", "Sunday (18 April 2027) : 3pm & 8pm", sunday],
    [
      "the dates of another line",
      "Sun (18 Apr 2027): 3pm & 8pm\nSat, 17 Apr 2027: 8pm",
      ["2027-04-17 20:00", ...sunday],
    ],
    [
      "the weekdays of the line below, for the run",
      "Wed (14 Apr, 21 Apr): 8pm\nSat: 3pm",
      ["2027-04-14 20:00", "2027-04-17 15:00", "2027-04-21 20:00", "2027-04-24 15:00"],
    ],
    [
      "the weekdays of the line above, for the run",
      "Sat: 3pm\nTue (20 Apr 2027): 8pm",
      ["2027-04-17 15:00", "2027-04-20 20:00", "2027-04-24 15:00"],
    ],
    [
      "the first day of a range without its weekday, and the weekdays beside it",
      "Mon (15 Apr - 16 Apr 2027): 8pm\nSat: 4pm\nSun (18 Apr 2027): 3pm & 8pm",
      ["2027-04-15 20:00", "2027-04-17 16:00", ...sunday, "2027-04-24 16:00"],
    ],
    [
      "every time above a line that says nothing of when",
      "Sunday (18 April 2027) : 3pm & 8pm\nDoors open an hour before",
      sunday,
    ],
    ["a date after the run", "Sat (1 May 2027): 3pm", ["2027-05-01 15:00"]],
  ])("reads %s", (_, notes, shows) => {
    expectShows(notes, RUN, shows);
  });

  // The run has a December in each of six years, and gave the date the first of them.
  it.each<[string, string, string[]]>([
    ["of a date", "Sat (19 Dec 2026): 3pm", ["2026-12-19 15:00"]],
    [
      "at the end of a list",
      "Sat (18 Dec, 25 Dec 2027): 3pm",
      ["2027-12-18 15:00", "2027-12-25 15:00"],
    ],
    [
      "of a date beside a range",
      "Sat (19 Dec 2026): 3pm\nTue & Wed (29 Dec - 30 Dec 2026): 8pm",
      ["2026-12-19 15:00", "2026-12-29 20:00", "2026-12-30 20:00"],
    ],
    // Nothing says the year of the 12th. The older pattern gives it the first of the run.
    [
      "of a date beside one without a year",
      "Sun (12 Mar): 11am\nSat (19 Dec 2026): 3pm",
      ["2023-03-12 11:00", "2026-12-19 15:00"],
    ],
    // Only a line in brackets is left to the older pattern, which reads one time a day.
    [
      "of a date beside dates without brackets, with every time of these",
      "Fri (12 Mar 2027): 11am\n17 Apr: 8pm\n18 Apr: 3pm & 8pm",
      ["2023-04-17 20:00", "2023-04-18 15:00", "2023-04-18 20:00", "2027-03-12 11:00"],
    ],
  ])("takes the year %s, in a run of many years", (_, notes, shows) => {
    expectShows(notes, "Wed, 30 Nov 2022 - Fri, 31 Dec 2027", shows);
  });

  it("names a date that the calendar does not have, once, and reads the others", () => {
    const notes = "Sat (31 Apr 2027): 3pm\nSun (18 Apr 2027): 3pm & 8pm";
    const read = parseOccurrenceText(notes, RUN, "sistic")!;
    expect(read.occurrences!.map((o) => `${o.date} ${o.start_time}`)).toEqual(sunday);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        detail: '"31 Apr 2027" is not on the calendar, so no date was read from it',
        count: 1,
      }),
    ]);
  });
});

// The 15th is a Thursday, and the 20th a Tuesday.
describe("a weekday that the range does not have", () => {
  it.each<[string, string[]]>([
    ["Wed & Fri (15 Apr - 16 Apr 2027): 8pm", april("20:00", 16)],
    ["Mon & Tue (15 Apr - 16 Apr 2027): 8pm", april("20:00", 15)],
  ])("goes to the digest: %s", (notes, shows) => {
    const read = parseOccurrenceText(notes, RUN, "sistic")!;
    expect(read.occurrences!.map((o) => `${o.date} ${o.start_time}`)).toEqual(shows);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sistic",
        detail: `"${notes}" names a weekday that its dates do not have, so no show was read for it`,
        kind: "unwritten",
      }),
    ]);
  });

  it.each([
    "Tue - Sun (20 Apr - 23 Apr 2027): 8pm",
    "Tue to Sun (19 Apr - 23 Apr 2027): 8pm",
    "Fri & Sat (15 Apr - 17 Apr 2027): 8pm",
  ])("is no slip when the others fill the range: %s", (notes) => {
    parseOccurrenceText(notes, RUN, "sistic");
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("a day of the range that the calendar does not have", () => {
  const RUN_OF_APRIL = "Wed, 14 Apr - Fri, 30 Apr 2027";

  it("ends the range on the last day of the month, and the digest says so", () => {
    const notes = "Fri & Sat (23 Apr - 31 Apr 2027): 8pm";
    expectShows(notes, RUN_OF_APRIL, april("20:00", 23, 24, 30));
    drainStructureWarnings();
    parseOccurrenceText(notes, RUN_OF_APRIL, "sistic");
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sistic",
        detail: '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30',
        kind: "unwritten",
        count: 1,
      }),
    ]);
  });

  it.each([
    ["the first", "Sat (31 Apr - 8 May 2027): 8pm", "31 Apr 2027", []],
    [
      "the first of a second range on the line",
      "Fri (23 Apr - 23 Apr 2027): 3pm; Sat (31 Apr - 8 May 2027): 8pm",
      "31 Apr 2027",
      ["2027-04-23 15:00"],
    ],
    ["a date beside it", "Sat (31 Apr 2027): 3pm\nSat: 4pm", "31 Apr 2027", ["2027-04-17 16:00"]],
    ["a date above a remark", "Sat (31 Apr 2027): 3pm\nDoors open early", "31 Apr 2027", []],
  ])("is named when it is %s", (_, line, day, more) => {
    const notes = `Thu & Fri (15 Apr - 16 Apr 2027): 8pm\n${line}`;
    const read = parseOccurrenceText(notes, "Wed, 14 Apr - Fri, 23 Apr 2027", "sistic")!;
    expect(read.occurrences!.map((o) => `${o.date} ${o.start_time}`)).toEqual([
      ...april("20:00", 15, 16),
      ...more,
    ]);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        detail: `"${day}" is not on the calendar, so no date was read from it`,
        count: 1,
      }),
    ]);
  });
});

// The older pattern gives the first day of the range, or what the line had before.
describe("another text is read as before", () => {
  it.each<[string, string, string[]]>([
    ["no weekday in the range", "Mon (15 Apr - 17 Apr 2027): 8pm", april("20:00", 15)],
    ["an end before the start", "Tue - Fri (23 Apr - 20 Apr 2027): 8pm", april("20:00", 23)],
    [
      "an end before the start, each with its year",
      "Tue - Fri (23 Apr 2027 - 20 Apr 2027): 8pm",
      april("20:00", 23),
    ],
    ["a range of another year", "Thu - Sat (15 Apr - 17 Apr 2025): 8pm", april("20:00", 15)],
    [
      "a range below a line that can be its heading",
      "Box office\nMon - Fri (14 Apr - 23 Apr 2027): 10am - 6pm",
      ["2027-04-14 10:00 18:00"],
    ],
    ["a remark on the line", "Thu & Fri (15 Apr - 16 Apr 2027): 8pm onwards", april("20:00", 15)],
    [
      "a list in brackets beside a line that is not read",
      "Wed (14 Apr, 21 Apr): 3pm & 8pm\nDoors open at 7pm",
      april("15:00", 14, 21),
    ],
    ["an ordinal", "Every 2nd Sat (3 Apr - 30 Apr 2027): 2pm - 3pm", ["2027-04-03 14:00 15:00"]],
    ["no weekday", "Preview (14 Apr - 15 Apr 2027): 8pm", april("20:00", 14)],
  ])("%s", (_, notes, shows) => {
    expect(showsOf(notes, RUN)).toEqual(shows);
  });

  // It holds more than a schedule: `parseListedSessions` alone reads its dates.
  it("the description of an eventbrite event", () => {
    const notes = "Thu & Fri (15 Apr - 16 Apr 2027): 8pm";
    expect(parseMultiSessionNotes(notes, RUN, "eventbrite")?.date).toBe(TODAY);
  });
});
