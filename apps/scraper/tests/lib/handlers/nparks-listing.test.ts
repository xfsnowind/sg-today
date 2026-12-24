import { describe, expect, it } from "vitest";
import { resolveNparksCardTimes } from "../../../src/lib/handlers/nparks-listing.js";

describe("resolveNparksCardTimes", () => {
  const FIRST = "2027-01-09T00:00:00.000Z";
  const LAST = "2027-02-28T00:00:00.000Z";

  it.each<[string, string, string | null, [string, string | null]]>([
    [
      "opens on the first day and closes on the last",
      "09 Jan 2027 - 28 Feb 2027 09:00AM - 06:30PM",
      LAST,
      ["2027-01-09T09:00:00+08:00", "2027-02-28T18:30:00+08:00"],
    ],
    [
      "gives a card of one day no end",
      "Sat, 09 Jan 2027 09:00AM - 11:00AM",
      null,
      ["2027-01-09T09:00:00+08:00", null],
    ],
    [
      "reads a single time as the opening one",
      "09 Jan 2027 - 28 Feb 2027 7:30PM",
      LAST,
      ["2027-01-09T19:30:00+08:00", LAST],
    ],
    [
      "reads noon and midnight",
      "Sat, 09 Jan 2027 12:00AM - 12:15PM",
      LAST,
      ["2027-01-09T00:00:00+08:00", "2027-02-28T12:15:00+08:00"],
    ],
    [
      "adds no 12 hours to a time that is already in 24 hours",
      "Sat, 09 Jan 2027 18:00PM",
      null,
      ["2027-01-09T18:00:00+08:00", null],
    ],
    [
      "holds an hour that does not exist at 23",
      "Sat, 09 Jan 2027 10:00AM - 30:00PM",
      LAST,
      ["2027-01-09T10:00:00+08:00", "2027-02-28T23:00:00+08:00"],
    ],
    ["leaves the days of a block with no time", "Sat, 09 Jan 2027", LAST, [FIRST, LAST]],
  ])("%s", (_what, block, end, expected) => {
    expect(resolveNparksCardTimes(block, FIRST, end)).toEqual(expected);
  });
});
