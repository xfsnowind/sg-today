import { describe, it, expect } from "vitest";
import { weekendWindow, toPoolRow, poolLine } from "../fb-pool.js";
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

  it("prints the price as free, a range, or unknown", () => {
    expect(toPoolRow(ev({}), W).price).toBe("free");
    expect(toPoolRow(ev({ is_free: false, price_min: 20, price_max: 30 }), W).price).toBe("$20–30");
    expect(toPoolRow(ev({ is_free: false }), W).price).toBe("?");
  });
});

describe("poolLine", () => {
  it("is one compact line the model can scan", () => {
    const line = poolLine(toPoolRow(ev({}), weekendWindow("2026-10-30")), 7);
    expect(line).toBe(
      "#7 Sat 31 11:00–12:00 [nlb · family,free] Storytime @ Punggol Library {NE} | free",
    );
  });

  it("marks east venues {E}", () => {
    const r = toPoolRow(
      ev({ description: "📍 Tampines Regional Library — About" }),
      weekendWindow("2026-10-30"),
    );
    expect(poolLine(r, 1)).toContain("@ Tampines Regional Library {E} |");
  });
});
