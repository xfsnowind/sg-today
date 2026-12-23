import { describe, expect, it } from "vitest";
import { parseDayRange } from "@sg-today/types";
import {
  dateViewOf,
  homeQueryString,
  presetOf,
  rangeOf,
  readHomeFilters,
  selectRange,
  type HomeFilters,
} from "@/app/[locale]/_home/home-filters";

const read = (query: string, initial = {}) => readHomeFilters(new URLSearchParams(query), initial);
const preset = (date: "today" | "tomorrow" | "week", category = "all"): HomeFilters => ({
  when: { kind: "preset", date },
  category,
});
const range = (from: string | null, to: string | null, category = "all"): HomeFilters => ({
  when: { kind: "range", range: parseDayRange(from, to) },
  category,
});

describe("readHomeFilters", () => {
  it("opens on today, all categories", () => {
    expect(read("")).toEqual(preset("today"));
  });

  it("reads the date and the category", () => {
    expect(read("date=tomorrow&category=tech")).toEqual(preset("tomorrow", "tech"));
  });

  it("falls back to today for a date it does not know", () => {
    expect(read("date=someday")).toEqual(preset("today"));
  });

  it("the route's date and category win over the query's", () => {
    expect(read("date=tomorrow&category=tech", { date: "week", category: "music" })).toEqual(
      preset("week", "music"),
    );
  });

  it("a range wins over the query's date and the route's (review F6)", () => {
    expect(read("date=tomorrow&from=2026-04-20&to=2026-04-21")).toEqual(
      range("2026-04-20", "2026-04-21"),
    );
    expect(read("to=2026-04-21", { date: "week" })).toEqual(range(null, "2026-04-21"));
  });

  it("ignores a range that is no window", () => {
    expect(read("date=tomorrow&from=2026-13-01")).toEqual(preset("tomorrow"));
    expect(read("date=tomorrow&from=2026-04-21&to=2026-04-20")).toEqual(preset("tomorrow"));
  });
});

describe("homeQueryString", () => {
  it("leaves the defaults out", () => {
    expect(homeQueryString(preset("today"), "")).toBe("");
  });

  it("writes date, category, search, mockDate in that order", () => {
    expect(homeQueryString(preset("week", "tech"), "ai & art", "2026-04-15T14:00:00")).toBe(
      "date=week&category=tech&search=ai+%26+art&mockDate=2026-04-15T14%3A00%3A00",
    );
  });

  it("writes a range after the search, and no date", () => {
    expect(homeQueryString(range("2026-04-20", "2026-04-21", "arts"), "ai")).toBe(
      "category=arts&search=ai&from=2026-04-20&to=2026-04-21",
    );
    expect(homeQueryString(range(null, "2026-04-21"), "")).toBe("to=2026-04-21");
  });

  it("reads back as the view it was written from", () => {
    for (const filters of [preset("tomorrow", "food"), range("2026-04-20", null, "food")]) {
      expect(read(homeQueryString(filters, "ai"))).toEqual(filters);
    }
  });
});

describe("selectRange", () => {
  const picked = parseDayRange("2026-04-20", null);

  it("replaces a preset", () => {
    expect(selectRange({ kind: "preset", date: "week" }, picked)).toEqual({
      kind: "range",
      range: picked,
    });
  });

  it("clearing a range opens today", () => {
    const none = { from: null, to: null };
    expect(selectRange({ kind: "range", range: picked }, none)).toEqual({
      kind: "preset",
      date: "today",
    });
  });

  it("clearing with no range set keeps the preset", () => {
    const week = { kind: "preset", date: "week" } as const;
    expect(selectRange(week, { from: null, to: null })).toEqual(week);
  });
});

describe("a selection as each consumer reads it", () => {
  it("a preset", () => {
    const { when } = preset("week");
    expect([dateViewOf(when), presetOf(when), rangeOf(when)]).toEqual([
      "week",
      "week",
      { from: null, to: null },
    ]);
  });

  it("a range is its own view, and today where only a preset fits", () => {
    const { when } = range("2026-04-20", null);
    expect([dateViewOf(when), presetOf(when), rangeOf(when)]).toEqual([
      "range",
      "today",
      { from: "2026-04-20", to: null },
    ]);
  });

  it("a preset hands the picker the same empty range every time", () => {
    // The picker resets an open draft when its `value` changes identity.
    expect(rangeOf(preset("today").when)).toBe(rangeOf(preset("week").when));
  });
});
