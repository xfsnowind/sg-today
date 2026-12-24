/**
 * "Thur" and "Thurs" are Thursday (#668). The parser knew only "Thu" and "Thursday", so a
 * line of "Thur : 8pm" gave no session, and as a line that is not schedule it also ended
 * the reading of the second time on the lines below it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";
import { generateOccurrences } from "../../src/lib/occurrences/occurrence-generator.js";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";

/** The sessions as sistic builds them from a week. */
function sessionsOf(notes: string, eventDate: string): string[] {
  const { startDate, endDate, ...week } = parseOccurrenceText(notes, eventDate)!;
  return generateOccurrences({ startDate: startDate!, endDate: endDate!, ...week }).map(
    (o) => `${o.date} ${o.start_time}`,
  );
}

afterEach(() => vi.useRealTimers());

describe("a Thursday written Thur or Thurs", () => {
  // SISTIC detail of 2026-12-24, pgl0427.
  it("has the opening night of Puteri Gunung Ledang, and both shows of the weekend", () => {
    const notes = "<p>Thur : 8pm&nbsp;<br>Fri : 8pm<br>Sat &amp; Sun : 2.30pm &amp; 8pm</p>";

    expect(sessionsOf(notes, "Thu, 08 Apr - Sun, 11 Apr 2027")).toEqual([
      "2027-04-08 20:00",
      "2027-04-09 20:00",
      "2027-04-10 14:30",
      "2027-04-10 20:00",
      "2027-04-11 14:30",
      "2027-04-11 20:00",
    ]);
  });

  it.each([
    ["Thurs: 8pm", [4]],
    ["Every Thurs 7.30pm - 8.30pm", [4]],
    ["Thur - Sat: 8pm", [4, 5, 6]],
    ["Tue to Thurs, 8pm", [2, 3, 4]],
    ["Thu: 8pm", [4]],
    ["Thursdays: 8pm", [4]],
  ])("%s", (text, weekdays) => {
    expect(parseOccurrenceText(text, "")!.weekdays).toEqual(weekdays);
  });

  it.each(["Thur to Sun, 2pm", "Thurs to Sun, 2pm"])("%s is on this Friday", (text) => {
    vi.useFakeTimers({ now: new Date("2026-12-25T03:00:00+08:00"), toFake: ["Date"] });
    expect(parseMultiSessionNotes(`<p>${text}</p>`)).toMatchObject({
      date: "2026-12-25",
      start: "14:00",
    });
  });
});
