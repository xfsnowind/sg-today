/**
 * The /concerts filter predicates (#60 Task 7).
 *
 * Both of these had an intuitive form that would have shipped a broken filter,
 * so each test names the wrong version it rules out.
 */
import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { CONCERT_FILTER_KEYS, matchesConcertFilter } from "@/lib/concert-filters";
import { JUST_ON_SALE_DAYS } from "@/lib/concert-badge";

const NOW = new Date("2026-09-03T12:00:00Z");
const DAY = 86_400_000;

function ev(over: Partial<Event>): Event {
  return {
    id: "c1",
    title: "Concert",
    start_time: "2026-12-01T12:00:00Z",
    end_time: null,
    category: ["music"],
    is_free: false,
    is_sold_out: false,
    is_sold_out_known: false,
    on_sale_at: null,
    source: "sistic",
    ...over,
  } as Event;
}

describe("CONCERT_FILTER_KEYS", () => {
  // `free` is deliberately absent. `is_free` is effectively always false for a
  // concert, so the chip would sit at count 0 forever. It would be hidden at
  // runtime by the count>0 rule, but a reader of the code could not tell that
  // was intentional — not adding it says so plainly.
  it("offers only the two filters that carry information", () => {
    expect([...CONCERT_FILTER_KEYS]).toEqual(["on-sale-recent", "has-tickets"]);
  });
});

describe("matchesConcertFilter — has-tickets", () => {
  // 🚨 The intuitive predicate `is_sold_out_known && !is_sold_out` is true ONLY
  // for sources that report availability — today just SISTIC. Clicking the
  // chip would make all 26 sportshub headliners (BTS, Bruno Mars, Jay Chou)
  // vanish, and the chip would not self-hide because its count is still ~189.
  it("keeps an event no source has checked", () => {
    expect(matchesConcertFilter(ev({ is_sold_out_known: false }), "has-tickets", NOW)).toBe(true);
  });

  it("keeps an event confirmed available", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: true, is_sold_out: false }), "has-tickets", NOW),
    ).toBe(true);
  });

  it("drops only an event confirmed sold out", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: true, is_sold_out: true }), "has-tickets", NOW),
    ).toBe(false);
  });

  // A hardcoded `is_sold_out: true` with nothing observed is the legacy shape
  // 13 scrapers write; it must not be believed.
  it("ignores an unobserved sold-out flag", () => {
    expect(
      matchesConcertFilter(ev({ is_sold_out_known: false, is_sold_out: true }), "has-tickets", NOW),
    ).toBe(true);
  });
});

describe("matchesConcertFilter — on-sale-recent", () => {
  it("keeps a release inside the window", () => {
    const recent = new Date(NOW.getTime() - 5 * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: recent }), "on-sale-recent", NOW)).toBe(true);
  });

  it("drops a release older than the window", () => {
    const old = new Date(NOW.getTime() - (JUST_ON_SALE_DAYS + 1) * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: old }), "on-sale-recent", NOW)).toBe(false);
  });

  // The window has to match the badge exactly, or a card can read "just on
  // sale" while the filter that means the same thing excludes it.
  it("uses the same window as the badge", () => {
    const edge = new Date(NOW.getTime() - JUST_ON_SALE_DAYS * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: edge }), "on-sale-recent", NOW)).toBe(true);
  });

  it("drops an event with no release time", () => {
    expect(matchesConcertFilter(ev({ on_sale_at: null }), "on-sale-recent", NOW)).toBe(false);
  });

  // A future release is not "recently on sale" — tickets are not purchasable
  // yet. Same guard as the badge.
  it("drops a release that has not happened yet", () => {
    const future = new Date(NOW.getTime() + 5 * DAY).toISOString();
    expect(matchesConcertFilter(ev({ on_sale_at: future }), "on-sale-recent", NOW)).toBe(false);
  });
});

describe("matchesConcertFilter — no filter", () => {
  it("keeps everything when nothing is selected", () => {
    expect(matchesConcertFilter(ev({}), null, NOW)).toBe(true);
  });
});
