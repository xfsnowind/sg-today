import { describe, expect, it } from "vitest";
import { parseDayRange, type IsoDay } from "@sg-today/types";
import { isRangeActive } from "@/lib/date-range";
import {
  addDaysIso,
  addMonths,
  buildMonthGrid,
  dayCell,
  draftPreview,
  draftStatus,
  nextDraft,
  nightCount,
  rangeBounds,
  rangePresets,
} from "@/lib/range-calendar";

const range = (from: string | null, to: string | null) => parseDayRange(from, to);
function day(iso: string): IsoDay {
  const { from } = range(iso, null);
  if (!from) throw new Error(`not a day: ${iso}`);
  return from;
}

describe("isRangeActive", () => {
  it("is true with either end", () => {
    expect(isRangeActive(range("2026-04-18", null))).toBe(true);
    expect(isRangeActive(range(null, "2026-04-18"))).toBe(true);
    expect(isRangeActive(range(null, null))).toBe(false);
  });
});

describe("days and months", () => {
  it.each([
    ["2026-04-30", 1, "2026-05-01"],
    ["2026-12-31", 1, "2027-01-01"],
    ["2026-01-01", -1, "2025-12-31"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2026-04-15", 180, "2026-10-12"],
  ])("%s %i days on is %s", (from, n, to) => {
    expect(addDaysIso(day(from), n)).toBe(to);
    expect(nightCount(day(from), day(to))).toBe(n);
  });

  it.each([
    ["2026-04", 1, "2026-05"],
    ["2026-12", 1, "2027-01"],
    ["2027-01", -1, "2026-12"],
    ["2026-04", -16, "2024-12"],
  ])("%s %i months on is %s", (from, n, to) => {
    expect(addMonths(from, n)).toBe(to);
  });

  it.each([
    // The 1st is a Wednesday, a Monday and a Sunday.
    ["2026-04", 2, 30, 35],
    ["2027-02", 0, 28, 28],
    ["2026-02", 6, 28, 35],
    ["2028-02", 1, 29, 35],
  ])("the grid of %s has %i empty cells, then %i days, in %i cells", (month, lead, days, cells) => {
    const grid = buildMonthGrid(month);
    expect(grid).toHaveLength(cells);
    expect(grid.slice(0, lead)).toEqual(Array(lead).fill(null));
    expect(grid[lead]).toBe(`${month}-01`);
    expect(grid[lead + days - 1]).toBe(`${month}-${days}`);
    expect(grid.slice(lead + days).every((cell) => cell === null)).toBe(true);
  });
});

describe("rangePresets", () => {
  const presets = (today: string) =>
    Object.fromEntries(rangePresets(day(today)).map((p) => [p.key, p.range]));

  it("are today, this weekend and the next 7 and 30 days", () => {
    expect(presets("2026-04-15")).toEqual({
      today: range("2026-04-15", "2026-04-15"),
      weekend: range("2026-04-18", "2026-04-19"),
      next7: range("2026-04-15", "2026-04-22"),
      next30: range("2026-04-15", "2026-05-15"),
    });
  });

  it.each([
    ["Monday", "2026-04-13", "2026-04-18"],
    ["Friday", "2026-04-17", "2026-04-18"],
    ["Saturday", "2026-04-18", "2026-04-18"],
    ["Sunday", "2026-04-19", "2026-04-25"],
    ["the last day of a month", "2026-04-30", "2026-05-02"],
  ])("the weekend seen from %s", (_name, today, saturday) => {
    expect(presets(today).weekend).toEqual({
      from: saturday,
      to: addDaysIso(day(saturday), 1),
    });
  });
});

describe("rangeBounds", () => {
  const today = day("2026-04-15");
  it.each([
    [{ disablePast: false }, { min: "2026-03-16", max: undefined }],
    [{ disablePast: true }, { min: "2026-04-15", max: undefined }],
    [
      { disablePast: true, maxAheadDays: 30 },
      { min: "2026-04-15", max: "2026-05-15" },
    ],
    [
      { disablePast: true, maxAheadDays: 0 },
      { min: "2026-04-15", max: "2026-04-15" },
    ],
  ])("%j", (options, bounds) => {
    expect(rangeBounds(today, options)).toEqual(bounds);
  });
});

describe("nextDraft", () => {
  it.each([
    ["the first tap starts", [null, null], "2026-04-18", ["2026-04-18", null]],
    ["the second ends", ["2026-04-18", null], "2026-04-20", ["2026-04-18", "2026-04-20"]],
    ["the same day twice", ["2026-04-18", null], "2026-04-18", ["2026-04-18", "2026-04-18"]],
    ["an earlier second tap restarts", ["2026-04-18", null], "2026-04-17", ["2026-04-17", null]],
    ["a third restarts", ["2026-04-18", "2026-04-20"], "2026-04-19", ["2026-04-19", null]],
    // Review F13: a shared `?to=` link keeps its end.
    ["until-only takes a start", [null, "2026-04-20"], "2026-04-17", ["2026-04-17", "2026-04-20"]],
    ["until-only, its own day", [null, "2026-04-20"], "2026-04-20", ["2026-04-20", "2026-04-20"]],
    ["until-only, a later day", [null, "2026-04-20"], "2026-04-21", ["2026-04-21", null]],
  ] as const)("%s", (_name, [from, to], tapped, [nextFrom, nextTo]) => {
    expect(nextDraft(range(from, to), day(tapped))).toEqual({ from: nextFrom, to: nextTo });
  });
});

describe("draftStatus", () => {
  const bounds = { min: day("2026-04-15"), max: day("2026-05-15") };
  it.each([
    [range(null, null), "ok"],
    [range("2026-04-15", "2026-05-15"), "ok"],
    [range("2026-04-14", "2026-04-20"), "outOfBounds"],
    [range("2026-04-20", "2026-05-16"), "outOfBounds"],
    [range("2026-04-14", null), "outOfBounds"],
    [range(null, "2026-05-16"), "outOfBounds"],
    [{ from: day("2026-04-20"), to: day("2026-04-18") }, "inverted"],
    [{ from: day("2026-06-20"), to: day("2026-04-01") }, "inverted"],
  ])("%j is %s", (draft, status) => {
    expect(draftStatus(draft, bounds)).toBe(status);
  });

  it("no last day: any day ahead is fine, the first day still counts (review F15)", () => {
    const open = { min: day("2026-03-16") };
    expect(draftStatus(range("2026-04-16", "2030-01-01"), open)).toBe("ok");
    expect(draftStatus(range("2026-01-01", "2026-04-16"), open)).toBe("outOfBounds");
  });
});

describe("draftPreview", () => {
  it.each([
    [range(null, null), { kind: "pick" }],
    [range("2026-04-18", null), { kind: "from", from: "2026-04-18" }],
    [range(null, "2026-04-18"), { kind: "until", to: "2026-04-18" }],
    [range("2026-04-18", "2026-04-18"), { kind: "sameDay", day: "2026-04-18" }],
    [
      range("2026-04-30", "2026-05-02"),
      { kind: "span", from: "2026-04-30", to: "2026-05-02", nights: 2 },
    ],
  ])("%j", (draft, preview) => {
    expect(draftPreview(draft)).toEqual(preview);
  });
});

describe("dayCell", () => {
  const bounds = { min: day("2026-04-15"), max: day("2026-04-25") };
  const cell = (iso: string, draft = range(null, null), hovered: string | null = null) =>
    dayCell(day(iso), draft, hovered ? day(hovered) : null, bounds, day("2026-04-15"));
  const band = (draft = range(null, null), hovered: string | null = null) =>
    ["17", "18", "19", "20", "21"].map((d) => {
      const { inBand, bandStart, bandEnd } = cell(`2026-04-${d}`, draft, hovered);
      return !inBand ? "-" : bandStart ? "(" : bandEnd ? ")" : "=";
    });

  it("marks today and the days outside the window", () => {
    expect(cell("2026-04-15")).toMatchObject({ today: true, disabled: false });
    expect(cell("2026-04-14")).toMatchObject({ today: false, disabled: true });
    expect(cell("2026-04-25")).toMatchObject({ disabled: false });
    expect(cell("2026-04-26")).toMatchObject({ disabled: true });
  });

  it("marks both ends of the draft, also with one end open", () => {
    const ends = (draft: ReturnType<typeof range>) =>
      ["18", "19", "20"].filter((d) => cell(`2026-04-${d}`, draft).endpoint);
    expect(ends(range("2026-04-18", "2026-04-20"))).toEqual(["18", "20"]);
    expect(ends(range("2026-04-18", null))).toEqual(["18"]);
    expect(ends(range(null, "2026-04-20"))).toEqual(["20"]);
  });

  it("draws the band from end to end", () => {
    expect(band(range("2026-04-18", "2026-04-20"))).toEqual(["-", "(", "=", ")", "-"]);
    // One day has no band, and neither has a range with an open end.
    expect(band(range("2026-04-18", "2026-04-18"))).toEqual(["-", "-", "-", "-", "-"]);
    expect(band(range("2026-04-18", null))).toEqual(["-", "-", "-", "-", "-"]);
    expect(band(range(null, "2026-04-20"))).toEqual(["-", "-", "-", "-", "-"]);
  });

  it("previews the band up to a later hovered day until the end is picked", () => {
    const from = range("2026-04-18", null);
    expect(band(from, "2026-04-20")).toEqual(["-", "(", "=", ")", "-"]);
    expect(band(from, "2026-04-17")).toEqual(["-", "-", "-", "-", "-"]);
    expect(band(range("2026-04-18", "2026-04-19"), "2026-04-21")).toEqual([
      "-",
      "(",
      ")",
      "-",
      "-",
    ]);
  });
});
