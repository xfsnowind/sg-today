/**
 * "27 - 29 Jan 2027, 8pm" on a line of a list of dates is a show on each of the days (#669).
 * Only the last of them was read, and a "- " before the line cost it its second time.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";

const sessionsOf = (notes: string, eventDate: string) =>
  parseOccurrenceText(notes, eventDate)
    ?.occurrences?.map((o) => `${o.date} ${o.start_time}`)
    .sort();

// SISTIC detail of 2026-12-24, gatsby0227.
const GATSBY =
  "<p>- 27 - 29 Jan 2027, 8pm<br>- 30 Jan 2027, 3pm &amp; 8pm<br>" +
  "- 31 Jan 2027, 2pm &amp; 7pm<br>- 2 - 4 Feb 2027, 8pm</p>";
const GATSBY_RUN = "Wed, 27 Jan - Thu, 04 Feb 2027";

afterEach(() => vi.useRealTimers());

describe("days in a row on a line of a list of dates", () => {
  it("has all ten shows of The Great Gatsby, and none on the day it leaves out", () => {
    expect(sessionsOf(GATSBY, GATSBY_RUN)).toEqual([
      "2027-01-27 20:00",
      "2027-01-28 20:00",
      "2027-01-29 20:00",
      "2027-01-30 15:00",
      "2027-01-30 20:00",
      "2027-01-31 14:00",
      "2027-01-31 19:00",
      "2027-02-02 20:00",
      "2027-02-03 20:00",
      "2027-02-04 20:00",
    ]);
  });

  it("gives the second day as the next show after the first", () => {
    vi.useFakeTimers({ now: new Date("2027-01-28T03:00:00+08:00"), toFake: ["Date"] });
    expect(parseMultiSessionNotes(GATSBY, GATSBY_RUN)).toMatchObject({
      date: "2027-01-28",
      start: "20:00",
      endDate: "2027-02-04",
    });
  });

  // The run was not named day by day, and the first show was on its last (review of #842).
  it("reads the months in full as well", () => {
    const [long, short] = ["March", "Mar"].map(
      (month) => `27 - 29 ${month} 2027, 8pm\n31 ${month} 2027, 3pm`,
    );
    const run = "Sat, 27 Mar - Wed, 31 Mar 2027";
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00+08:00"), toFake: ["Date"] });
    expect(sessionsOf(long, run)).toEqual([
      "2027-03-27 20:00",
      "2027-03-28 20:00",
      "2027-03-29 20:00",
      "2027-03-31 15:00",
    ]);
    expect(parseMultiSessionNotes(long, run)).toMatchObject({
      date: "2027-03-27",
      endDate: "2027-03-31",
    });
    expect(parseMultiSessionNotes(long, run)).toEqual(parseMultiSessionNotes(short, run));
  });

  it.each(["Nov", "November"])("names a day that %s does not have in the digest", (month) => {
    resetStructureWarnings();
    const notes = `29 - 31 ${month} 2027, 8pm\n3 Dec 2027, 8pm`;
    parseOccurrenceText(notes, "Mon, 29 Nov - Fri, 03 Dec 2027", "sistic");
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("31 Nov"), count: 1 }),
    ]);
  });

  // Gardens by the Bay, "Nobel Laureates Portrait Exhibition". Its last line is the place.
  it("reads the days of a gbtb text that goes on with its place", () => {
    const text =
      "Tue, 6 Oct - Sun, 11 Oct 2026  \n  6 Oct: 1.00pm - 9.00pm \n" +
      "7 - 11 Oct: 10.00am - 9.00pm  \n  Silver Garden";
    expect(sessionsOf(text, text)).toEqual([
      "2026-10-06 13:00",
      "2026-10-07 10:00",
      "2026-10-08 10:00",
      "2026-10-09 10:00",
      "2026-10-10 10:00",
      "2026-10-11 10:00",
    ]);
  });

  // "27 - 29 Jan" can be the run, and the other lines the days that have a show.
  it.each([
    "27 - 29 Jan 2027, 8pm\n27 Jan 2027, 8pm\n29 Jan 2027, 8pm",
    "27 Jan 2027, 8pm\n29 Jan 2027, 8pm\n27 - 29 Jan 2027, 8pm",
    "27 - 29 Jan 2027, 8pm\n27 & 29 Jan 2027, 8pm",
    "27 - 29 Jan 2027, 8pm\n26 - 27 Jan 2027, 3pm",
  ])("adds no day to a run when another line has a date in it: %s", (text) => {
    const read = sessionsOf(text, "Tue, 26 Jan - Fri, 29 Jan 2027");
    expect(read).toContain("2027-01-29 20:00");
    expect(read).not.toContain("2027-01-28 20:00");
  });

  // A weekly rule makes the run weeks long, with a show on one day of each.
  it.each(["Every Saturday", "Weekly", "Saturdays only"])(
    "adds no day to a run beside a weekly rule: %s",
    (rule) => {
      const text = `2 - 23 Jan 2027, 2pm\n30 Jan 2027, 2pm\n${rule}`;
      expect(sessionsOf(text, "Sat, 02 Jan - Sat, 30 Jan 2027")).toEqual([
        "2027-01-23 14:00",
        "2027-01-30 14:00",
      ]);
    },
  );

  // Alone it only names its ends, and does not say that every day between has a show (#531).
  it.each([
    ["27 - 29 Jan 2027, 8pm", undefined],
    ["- 27 - 29 Jan 2027, 8pm", undefined],
    ["27 - 29 Jan 2027: 8pm", ["2027-01-29 20:00"]],
  ])("reads a run alone as before: %s", (text, sessions) => {
    expect(sessionsOf(text, text)).toEqual(sessions);
  });
});
