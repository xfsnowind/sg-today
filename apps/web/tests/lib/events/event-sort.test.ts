/**
 * Display ordering inside a time section: imaged cards first, sold out last,
 * chronological within each tier. See lib/events/display.ts for the rationale and
 * the accepted onepa consequence.
 */
import { describe, it, expect } from "vitest";
import { hasUsableImage, compareForDisplay } from "@/lib/events/display";
import { CATEGORIES } from "@sg-today/types";
import type { Event } from "@sg-today/types";

function ev(overrides: Partial<Event> = {}): Event {
  return {
    id: overrides.id ?? "id-1",
    title: overrides.title ?? "An Event",
    description: null,
    start_time: overrides.start_time ?? "2026-08-15T12:00:00+08:00",
    end_time: null,
    category: ["others"],
    is_free: false,
    is_sold_out: false,
    price_min: null,
    price_max: null,
    currency: "SGD",
    image_url: null,
    source: "onepa",
    source_id: "s1",
    source_url: null,
    ticket_url: null,
    venue: null,
    ...overrides,
  } as Event;
}

describe("hasUsableImage", () => {
  it("accepts an absolute http(s) URL", () => {
    expect(hasUsableImage(ev({ image_url: "https://cdn.example.com/a.jpg" }))).toBe(true);
    expect(hasUsableImage(ev({ image_url: "http://cdn.example.com/a.jpg" }))).toBe(true);
  });

  it("rejects null, empty, and whitespace-only", () => {
    expect(hasUsableImage(ev({ image_url: null }))).toBe(false);
    expect(hasUsableImage(ev({ image_url: "" }))).toBe(false);
    expect(hasUsableImage(ev({ image_url: "   " }))).toBe(false);
  });

  // Ranking and rendering must agree: next/image rejects a bare path.
  it("rejects a relative path, matching what the card will actually render", () => {
    expect(hasUsableImage(ev({ image_url: "/local/a.jpg" }))).toBe(false);
    expect(hasUsableImage(ev({ image_url: "data:image/png;base64,AAAA" }))).toBe(false);
  });
});

describe("compareForDisplay", () => {
  const withImg = ev({ id: "img", image_url: "https://cdn.example.com/a.jpg" });
  const noImg = ev({ id: "noimg", image_url: null });

  it("puts an event with an image ahead of one without", () => {
    expect(compareForDisplay(withImg, noImg)).toBeLessThan(0);
    expect(compareForDisplay(noImg, withImg)).toBeGreaterThan(0);
  });

  it("sinks sold-out events regardless of image", () => {
    const soldOutWithImg = ev({
      id: "so",
      is_sold_out: true,
      image_url: "https://cdn.example.com/a.jpg",
    });
    expect(compareForDisplay(noImg, soldOutWithImg)).toBeLessThan(0);
    expect(compareForDisplay(soldOutWithImg, noImg)).toBeGreaterThan(0);
  });

  it("returns 0 for equal-rank pairs so a stable sort preserves start_time", () => {
    const a = ev({ id: "a", image_url: "https://cdn.example.com/a.jpg" });
    const b = ev({ id: "b", image_url: "https://cdn.example.com/b.jpg" });
    expect(compareForDisplay(a, b)).toBe(0);
    expect(compareForDisplay(noImg, ev({ id: "other", image_url: null }))).toBe(0);
  });

  it("keeps chronological order within each tier under a real sort", () => {
    const events = [
      ev({ id: "n1", image_url: null, start_time: "2026-08-15T19:00:00+08:00" }),
      ev({ id: "i1", image_url: "https://x/1.jpg", start_time: "2026-08-15T19:30:00+08:00" }),
      ev({ id: "n2", image_url: null, start_time: "2026-08-15T20:00:00+08:00" }),
      ev({ id: "i2", image_url: "https://x/2.jpg", start_time: "2026-08-15T21:00:00+08:00" }),
      ev({ id: "so", is_sold_out: true, image_url: "https://x/3.jpg" }),
    ];
    const sorted = [...events].sort(compareForDisplay).map((e) => e.id);
    expect(sorted).toEqual(["i1", "i2", "n1", "n2", "so"]);
  });

  it("is a valid comparator: antisymmetric and reflexive-zero", () => {
    const cases = [
      withImg,
      noImg,
      ev({ id: "x", is_sold_out: true }),
      ev({ id: "y", is_sold_out: true, image_url: "https://x/y.jpg" }),
    ];
    for (const a of cases) {
      expect(compareForDisplay(a, a)).toBe(0);
      for (const b of cases) {
        // `|| 0` normalises -0 → 0: Math.sign(0) is +0 and negating it yields
        // -0, which toBe() treats as distinct via Object.is.
        const ab = Math.sign(compareForDisplay(a, b));
        const ba = Math.sign(compareForDisplay(b, a));
        expect(ab).toBe(-ba || 0);
      }
    }
  });
});

// Filter ordering is a product decision, not incidental. Tech sits BEFORE
// Workshops (requested 2026-08-17): the two overlap heavily — 78 of 81 tech
// events also carry `workshops` — so the more specific label should be the one
// a user reaches first. `CATEGORIES` order drives both the desktop tab strip
// and the mobile <select>, and CategoryTabs additionally uses the index for its
// overflow "More" cut, so the order is load-bearing rather than cosmetic.
describe("CATEGORIES filter order", () => {
  it("places tech immediately before workshops", () => {
    const ids = CATEGORIES.map((c) => c.id);
    expect(ids.indexOf("tech")).toBeGreaterThan(-1);
    expect(ids.indexOf("tech")).toBe(ids.indexOf("workshops") - 1);
  });

  it("keeps all/others as the first and last entries", () => {
    const ids = CATEGORIES.map((c) => c.id);
    expect(ids[0]).toBe("all");
    expect(ids.at(-1)).toBe("others");
  });
});

// Search results keep events that have already ended (they render greyed with
// an "Ended" badge — see getEvents' search carve-out). Chronological order then
// puts the dead ones FIRST, because they started earlier in the day: the
// 2026-09-12 weekend+tech+"ai" page would have led with three expired cards
// above the two attendable ones. So `ended` becomes the bottom tier — below
// sold-out, which at least might restock.
//
// The clock is a PARAMETER, not `Date.now()`: without it every fixture in this
// file (start_time in the past) would rank as ended and the tiering above would
// collapse. Browse views pass nothing and keep the original two-tier ranking.
describe("compareForDisplay — ended tier", () => {
  const NOW = Date.parse("2026-09-12T21:55:00+08:00");
  const ended = ev({
    id: "ended",
    image_url: "https://cdn.example.com/a.jpg",
    start_time: "2026-09-12T09:00:00+08:00",
    end_time: "2026-09-12T13:30:00+08:00",
  });
  const live = ev({
    id: "live",
    image_url: null,
    start_time: "2026-09-13T13:00:00+08:00",
    end_time: "2026-09-13T15:00:00+08:00",
  });

  it("sinks an ended event below an imageless one that is still attendable", () => {
    expect(compareForDisplay(live, ended, NOW)).toBeLessThan(0);
    expect(compareForDisplay(ended, live, NOW)).toBeGreaterThan(0);
  });

  it("sinks an ended event below a sold-out one", () => {
    const soldOut = ev({
      id: "so",
      is_sold_out: true,
      start_time: "2026-09-13T13:00:00+08:00",
      end_time: "2026-09-13T15:00:00+08:00",
    });
    expect(compareForDisplay(soldOut, ended, NOW)).toBeLessThan(0);
  });

  it("ignores ended-ness when no clock is passed", () => {
    // Imaged-first, exactly as before the ended tier existed.
    expect(compareForDisplay(ended, live)).toBeLessThan(0);
  });

  it("stays a valid comparator with a clock", () => {
    const cases = [ended, live, ev({ id: "x", is_sold_out: true, end_time: null })];
    for (const a of cases) {
      expect(compareForDisplay(a, a, NOW)).toBe(0);
      for (const b of cases) {
        expect(Math.sign(compareForDisplay(a, b, NOW))).toBe(
          -Math.sign(compareForDisplay(b, a, NOW)) || 0,
        );
      }
    }
  });
});
