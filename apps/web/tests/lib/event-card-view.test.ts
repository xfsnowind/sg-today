import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { cardBadge, categoryChips, venueLine } from "@/lib/event-card-view";
import { makeEvent } from "../helpers/event";

const NOW = new Date("2026-04-15T14:00:00+08:00");
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

describe("cardBadge", () => {
  // Fits every badge at once: over, sold out, on sale soon and just listed.
  const OVER = { start_time: inDays(-2), end_time: inDays(-1) };
  const SOLD_OUT = { is_sold_out: true, is_sold_out_known: true };
  const AHEAD = { start_time: inDays(60), end_time: null };
  const RELEASE = { on_sale_at: inDays(5) };
  const LISTED_NOW = { created_at: inDays(0) };

  const badge = (event: Partial<Event>, { markEnded = true } = {}) =>
    cardBadge(makeEvent(event), NOW, markEnded);

  it("takes the first that fits: ended, sold out, release, new", () => {
    expect(badge({ ...OVER, ...SOLD_OUT, ...RELEASE, ...LISTED_NOW })).toBe("ended");
    expect(badge({ ...AHEAD, ...SOLD_OUT, ...RELEASE, ...LISTED_NOW })).toBe("sold-out");
    expect(badge({ ...AHEAD, ...RELEASE, ...LISTED_NOW })).toBe("opening-soon");
    expect(badge({ ...AHEAD, ...LISTED_NOW })).toBe("new");
    expect(badge(AHEAD)).toBeNull();
  });

  it("says ended only when the caller asks for it", () => {
    expect(badge(OVER, { markEnded: false })).toBeNull();
    expect(badge({ ...OVER, ...SOLD_OUT }, { markEnded: false })).toBe("sold-out");
  });

  // 13 sources write `is_sold_out` without checking. The concert rail waits for
  // `is_sold_out_known`; this card does not.
  it("says sold out on the flag alone", () => {
    expect(badge({ ...AHEAD, is_sold_out: true, is_sold_out_known: false })).toBe("sold-out");
  });

  it("tells a fresh release from an old one", () => {
    expect(badge({ ...AHEAD, on_sale_at: inDays(-5) })).toBe("just-on-sale");
    expect(badge({ ...AHEAD, on_sale_at: inDays(-90) })).toBe("on-sale");
  });

  it("gives a release badge to a concert only", () => {
    expect(badge({ ...AHEAD, ...RELEASE, category: ["arts"] })).toBeNull();
    expect(badge({ ...AHEAD, ...RELEASE, category: ["arts", "music"] })).toBe("opening-soon");
  });

  it("leaves this week to the date, so New can show", () => {
    const thisWeek = { start_time: inDays(3), end_time: null, on_sale_at: inDays(-90) };
    expect(badge(thisWeek)).toBeNull();
    expect(badge({ ...thisWeek, ...LISTED_NOW })).toBe("new");
  });
});

describe("venueLine", () => {
  const line = (venue: string | null, description: string | null) =>
    venueLine(
      makeEvent({
        source: "eventbrite",
        description,
        venue: venue === null ? null : ({ id: "v1", name: venue } as Event["venue"]),
      }),
    );

  it.each([
    ["the venue", "Esplanade", "📍 Marina Bay Sands — Great show", "Esplanade"],
    ["the place that opens the description", null, "📍 Marina Bay Sands — Fun", "Marina Bay Sands"],
    ["the same for a venue without a name", "", "📍 Marina Bay Sands", "Marina Bay Sands"],
  ])("names %s", (_, venue, description, name) =>
    expect(line(venue, description)).toEqual({ kind: "venue", name }),
  );

  it.each([
    ["no description", null],
    ["a description without a place", "Great show at 📍 Marina Bay Sands"],
    ["an empty place", "📍 — Great show"],
  ])("names the source with %s", (_, description) =>
    expect(line(null, description)).toEqual({ kind: "source", name: "Eventbrite" }),
  );
});

describe("categoryChips", () => {
  const labels = (category: string[]) =>
    categoryChips(makeEvent({ category })).map((chip) => chip.label);

  it("names each category with its icon, and one it does not know by its id", () => {
    expect(labels(["music", "arts"])).toEqual(["🎵 Music & Nightlife", "🎨 Arts & Culture"]);
    expect(labels(["wellness"])).toEqual(["wellness"]);
  });

  it("leaves out free, then keeps three", () => {
    expect(labels(["free", "music", "arts", "food", "sports"])).toHaveLength(3);
    expect(labels(["free"])).toEqual([]);
  });
});
