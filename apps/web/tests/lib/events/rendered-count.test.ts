/**
 * `countRenderedEvents` — the number the hero, the date pill, the range trigger
 * and MobileFilters all show.
 *
 * It exists because the previous source for that number was `getEvents`' `dbMatchCount`
 * (the pre-filter PostgREST total), and the two sets are not the same one. The
 * rule now is: the number counts exactly the rows the page turns into cards, so
 * it is derived from the rendered array rather than reported alongside it.
 *
 * The split it has to model: `TimeSections` renders TIMED events one card per
 * occurrence (a Saturday workshop and a Sunday workshop are two cards on their
 * respective days), while `ExhibitionRail` collapses ALL-DAY rows to one card
 * per `event.id` via `dedupExhibitionEvents` (a year-long tour must not burn the
 * rail's 8 slots with itself).
 */
import { describe, it, expect } from "vitest";
import { countRenderedEvents } from "@/lib/events/classify";
import type { Event } from "@sg-today/types";

function ev(overrides: Partial<Event> = {}): Event {
  return {
    id: "id-1",
    title: "An Event",
    description: null,
    // 14:00 SGT — a real clock time, so not all-day by the midnight rule.
    start_time: "2026-09-12T06:00:00Z",
    end_time: "2026-09-12T08:00:00Z",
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

/**
 * An all-day row. Being in NO_TIME_SOURCES is NECESSARY but not sufficient —
 * `isAllDayEvent` additionally requires a placeholder time shape (SGT midnight,
 * or a sub-10am start with no end_time, or a >=2-day span), because a real
 * 8pm SISTIC concert from the same source list must keep its time bucket. SGT
 * midnight + no end_time is the clearest of the three.
 */
const allDay = (overrides: Partial<Event> = {}) =>
  ev({
    source: "natgallery",
    start_time: "2026-09-12T16:00:00Z", // 2026-09-13 00:00 SGT
    end_time: null,
    ...overrides,
  });

describe("countRenderedEvents", () => {
  it("is 0 for an empty result set", () => {
    expect(countRenderedEvents([])).toBe(0);
  });

  it("counts a timed event once", () => {
    expect(countRenderedEvents([ev()])).toBe(1);
  });

  it("counts EVERY occurrence of a timed recurring event", () => {
    // getEvents expands recurring rows to one per occurrence date and
    // TimeSections buckets each onto its own day — three cards, three counted.
    const rows = [
      ev({ id: "weekly", start_time: "2026-09-12T06:00:00Z" }),
      ev({ id: "weekly", start_time: "2026-09-13T06:00:00Z" }),
      ev({ id: "weekly", start_time: "2026-09-14T06:00:00Z" }),
    ];
    expect(countRenderedEvents(rows)).toBe(3);
  });

  it("counts an all-day event ONCE however many occurrence rows it has", () => {
    // The exhibition rail dedups by id, so these are one card, not three.
    const rows = [
      allDay({ id: "tour", start_time: "2026-09-12T16:00:00Z" }),
      allDay({ id: "tour", start_time: "2026-09-13T16:00:00Z" }),
      allDay({ id: "tour", start_time: "2026-09-14T16:00:00Z" }),
    ];
    expect(countRenderedEvents(rows)).toBe(1);
  });

  it("keeps distinct all-day events distinct", () => {
    const rows = [allDay({ id: "tour-a" }), allDay({ id: "tour-a" }), allDay({ id: "tour-b" })];
    expect(countRenderedEvents(rows)).toBe(2);
  });

  it("adds the two buckets — timed per occurrence plus distinct all-day", () => {
    const rows = [
      ev({ id: "t1" }),
      ev({ id: "t2" }),
      ev({ id: "weekly", start_time: "2026-09-12T06:00:00Z" }),
      ev({ id: "weekly", start_time: "2026-09-13T06:00:00Z" }),
      allDay({ id: "x" }),
      allDay({ id: "x" }),
      allDay({ id: "y" }),
    ];
    // 4 timed cards + 2 distinct all-day cards.
    expect(countRenderedEvents(rows)).toBe(6);
  });

  it("does not let a timed and an all-day row sharing an id cancel each other", () => {
    // Defensive: the buckets are counted independently, so an inconsistent
    // is_recurring/source pair can't make a card vanish from the total.
    const rows = [ev({ id: "same" }), allDay({ id: "same" })];
    expect(countRenderedEvents(rows)).toBe(2);
  });
});
