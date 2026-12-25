import { describe, it, expect } from "vitest";
import {
  weekendWindow,
  weekWindow,
  overlaps,
  toPoolRow,
  poolLine,
} from "../../src/social/fb-pool.js";
import type { Event } from "@sg-today/types";

const ev = (over: Partial<Event>): Event =>
  ({
    id: "e1",
    title: "Storytime",
    description: "📍 Punggol Library — About the Event",
    start_time: "2026-10-31T03:00:00Z",
    end_time: "2026-10-31T04:00:00Z",
    category: ["family", "free"],
    is_free: true,
    price_min: null,
    price_max: null,
    currency: "SGD",
    source: "nlb",
    source_url: "https://nlb.libcal.com/event/1?utm_source=sgtoday",
    venue: null,
    ...over,
  }) as Event;

describe("weekendWindow", () => {
  it("is Friday 00:00 to Monday 00:00 SGT, in UTC", () => {
    expect(weekendWindow("2026-10-30")).toEqual({
      from: "2026-10-29T16:00:00.000Z",
      to: "2026-11-01T16:00:00.000Z",
    });
  });
});

// Owner, 2026-12-01: four groups post a list of the whole week on Monday or
// Tuesday, so their pool is the week's Monday to the next Monday.
describe("weekWindow", () => {
  it("is the weekend's Monday 00:00 to the next Monday 00:00 SGT, in UTC", () => {
    expect(weekWindow("2026-12-11")).toEqual({
      from: "2026-12-06T16:00:00.000Z",
      to: "2026-12-13T16:00:00.000Z",
    });
  });
});

// The pool queries the week once and keeps the weekend's rows from it, so each
// event is probed once.
describe("overlaps", () => {
  const W = weekendWindow("2026-10-30");
  it("matches the pool query: starts before the end, and starts or ends inside", () => {
    expect(overlaps(ev({}), W)).toBe(true);
    expect(overlaps(ev({ start_time: "2026-10-27T03:00:00Z", end_time: null }), W)).toBe(false);
    expect(
      overlaps(ev({ start_time: "2026-10-27T03:00:00Z", end_time: "2026-10-30T03:00:00Z" }), W),
    ).toBe(true);
    expect(overlaps(ev({ start_time: "2026-11-01T16:00:00Z", end_time: null }), W)).toBe(false);
  });
});

// #182: a midnight end is the last day of an event without an end time, or the
// moment a party ends. The week pool and the weekend pool share the rule.
describe("an end at midnight", () => {
  const W = weekendWindow("2026-10-30");
  const row = (source: string, start: string, end: string) =>
    ev({
      source,
      start_time: `2026-10-${start}:00+08:00`,
      end_time: `2026-10-${end}:00+08:00`,
    });

  it("a party from Friday 8 pm to 12 am is on the Friday list only", () => {
    const party = row("eventbrite", "30T20:00", "31T00:00");
    expect(overlaps(party, W)).toBe(true);
    expect(toPoolRow(party, W).days).toEqual(["fri"]);
  });

  it("the party of the night before the weekend is not in the weekend pool", () => {
    expect(overlaps(row("eventbrite", "29T20:00", "30T00:00"), W)).toBe(false);
  });

  it("dates only, and two nights at SISTIC, keep their last day", () => {
    const lastDayFriday = row("sentosa", "01T00:00", "30T00:00");
    expect(overlaps(lastDayFriday, W)).toBe(true);
    expect(toPoolRow(lastDayFriday, W).days).toEqual(["fri"]);
    expect(toPoolRow(row("sistic", "30T20:00", "31T00:00"), W).days).toEqual(["fri", "sat"]);
    expect(toPoolRow(row("visitsg", "31T00:00", "31T00:00"), W).days).toEqual(["sat"]);
  });
});

describe("toPoolRow", () => {
  const W = weekendWindow("2026-10-30");

  it("takes the venue from the description when the venue row is empty, and tags the area", () => {
    const r = toPoolRow(ev({}), W);
    expect(r.venue).toBe("Punggol Library");
    expect(r.area).toBe("northeast");
    expect(r.days).toEqual(["sat"]);
    expect(r.running).toBe(false);
    expect(r.source_url).toBe("https://nlb.libcal.com/event/1");
  });

  it("places a onePA event with a text where it is held, not where its club is", () => {
    const r = toPoolRow(
      ev({
        source: "onepa",
        description:
          "📍 BBQ Pit at Blk 75 Bedok North Road (Fengshan Mulberry RN) — Come and join us. (Fengshan Mulberry RN)",
      }),
      W,
    );
    expect(r.venue).toBe("BBQ Pit at Blk 75 Bedok North Road (Fengshan Mulberry RN)");
    expect(r.area).toBe("east");
  });

  // Exhibitions and SISTIC run bounds start weeks before the weekend; they
  // are kept but marked, since their stored start is not a session time.
  it("marks a listing that started before the weekend as running, on every day it covers", () => {
    const r = toPoolRow(
      ev({ start_time: "2026-09-05T02:00:00Z", end_time: "2027-03-31T10:00:00Z" }),
      W,
    );
    expect(r.running).toBe(true);
    expect(r.days).toEqual(["fri", "sat", "sun"]);
  });

  it("names the weekdays a row covers in a week pool", () => {
    const wk = weekWindow("2026-10-30");
    const r = toPoolRow(ev({ start_time: "2026-10-27T10:00:00Z", end_time: null }), wk);
    expect(r.days).toEqual(["tue"]);
    expect(r.running).toBe(false);
    const ex = toPoolRow(
      ev({ start_time: "2026-09-05T02:00:00Z", end_time: "2027-03-31T10:00:00Z" }),
      wk,
    );
    expect(ex.days).toEqual(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
    expect(ex.running).toBe(true);
  });

  it.each<[string, string, Partial<Event>]>([
    ["free", "free", {}],
    ["a range", "$20–30", { is_free: false, price_min: 20, price_max: 30 }],
    [
      "a range from free",
      "free – $19",
      { is_free: false, price_min: 0, price_max: 19, source: "eventbrite" },
    ],
    [
      "at most the highest price",
      "up to $12",
      { is_free: false, price_min: null, price_max: 12, source: "onepa" },
    ],
    ["unknown", "?", { is_free: false }],
  ])("prints the price as %s: %s", (_what, price, over) => {
    expect(toPoolRow(ev(over), W).price).toBe(price);
  });

  it("names a non-SGD currency, since a bare $ reads as SGD", () => {
    const paid = { is_free: false, price_min: 20, price_max: 30 };
    expect(toPoolRow(ev({ ...paid, currency: "USD" }), W).price).toBe("US$20–30");
    expect(toPoolRow(ev({ ...paid, currency: "AUD", price_max: 20 }), W).price).toBe("A$20");
    expect(toPoolRow(ev({ ...paid, currency: "EUR" }), W).price).toBe("€20–30");
  });
});

describe("poolLine", () => {
  it("is one compact line the model can scan", () => {
    const line = poolLine(toPoolRow(ev({}), weekendWindow("2026-10-30")), 7);
    expect(line).toBe(
      "#7 Sat 31 11:00–12:00 [nlb · family,free] Storytime @ Punggol Library {NE} | free",
    );
  });

  it("prints a listing running all through the week as 'all week'", () => {
    const r = toPoolRow(
      ev({ start_time: "2026-09-05T02:00:00Z", end_time: "2027-03-31T10:00:00Z" }),
      weekWindow("2026-10-30"),
    );
    expect(poolLine(r, 2)).toBe(
      "#2 RUNNING all week (until 31 Mar) [nlb · family,free] Storytime @ Punggol Library {NE} | free",
    );
  });

  // A listing with no time of day is stored at SGT midnight. "Thu 31 00:00–00:00"
  // stood for a beach party in the pool of 2026-12-28.
  it.each([
    ["2026-10-30T16:00:00Z", "2026-10-30T16:00:00Z", "Sat 31"],
    ["2026-10-30T16:00:00Z", null, "Sat 31"],
    ["2026-10-30T16:00:00Z", "2026-11-09T16:00:00Z", "Sat 31–Tue 10"],
  ])("prints only the day of a listing without a time: %s to %s", (start_time, end_time, when) => {
    const r = toPoolRow(ev({ start_time, end_time }), weekendWindow("2026-10-30"));
    expect(poolLine(r, 3)).toBe(
      `#3 ${when} [nlb · family,free] Storytime @ Punggol Library {NE} | free`,
    );
  });

  it("keeps the midnight at which a timed event ends", () => {
    const r = toPoolRow(
      ev({ start_time: "2026-10-31T12:00:00Z", end_time: "2026-10-31T16:00:00Z" }),
      weekendWindow("2026-10-30"),
    );
    expect(poolLine(r, 4)).toMatch(/^#4 Sat 31 20:00–Sun 1 00:00 \[/);
  });

  it("marks east venues {E}", () => {
    const r = toPoolRow(
      ev({ description: "📍 Tampines Regional Library — About" }),
      weekendWindow("2026-10-30"),
    );
    expect(poolLine(r, 1)).toContain("@ Tampines Regional Library {E} |");
  });
});
