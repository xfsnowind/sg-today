/**
 * `live-music` becomes "next week's ACTION", with a Sports Hub quota.
 *
 * TWO CHANGES, both scoped to this one theme.
 *
 * 1. THE POOL. The theme used `weekend-lookahead`, which is
 *    `[release, next Monday)` — on a Sunday release that collapses to ONE day.
 *    Worse, it can only ever contain shows PLAYING in that window, and the
 *    Sports Hub's 22 future music events all play between October and next
 *    April. So the arena headliners were structurally unreachable: no amount
 *    of scoring can lift an event that is not in the pool.
 *
 *    The theme now also admits events whose TICKETS are the news — released in
 *    the last 30 days, or opening soon — regardless of when they play. That is
 *    what makes Stray Kids, YOASOBI and NCT 127 eligible at all.
 *
 * 2. THE QUOTA. Sports Hub events fill first, up to a cap, then other sources
 *    compete for what is left. Measured why a plain score bonus could not do
 *    this: sportshub already has the HIGHEST mean score (7.1 vs sistic's 6.2)
 *    yet held only 3 of the top 15 slots, because sistic brings 185 events to
 *    sportshub's 22 and wins on sheer volume — and because the category cap
 *    (2 per `category[0]`) admits only 2 of them in the first pass, 21 of the
 *    22 being `category[0] === "music"`.
 *
 *    A CAP rather than a blanket exemption: with 22 candidates and a 17-slot
 *    rednote target, exempting sportshub outright would let it take nearly the
 *    whole post — including `[POSTPONED] Post Malone` and `Fan Swap Zone`,
 *    which is not a concert. Half the post is the compromise.
 */
import { describe, it, expect } from "vitest";
import {
  computeDateWindow,
  liveMusicPool,
  selectEvents,
  isTicketNews,
  SPORTSHUB_QUOTA,
} from "../../src/social/query.js";
import { THEMES } from "../../src/social/types.js";
import type { Event } from "@sg-today/types";

const RELEASE = "2026-09-06"; // a Sunday — the day the old window collapsed on

function ev(over: Partial<Event> & { id: string }): Event {
  return {
    title: `Show ${over.id}`,
    description: null,
    start_time: "2026-11-01T12:00:00Z",
    end_time: null,
    category: ["music"],
    is_free: false,
    is_sold_out: false,
    is_sold_out_known: false,
    on_sale_at: null,
    price_min: 100,
    price_max: 200,
    image_url: "https://example.com/a.jpg",
    source: "sistic",
    source_url: `https://example.com/${over.id}`,
    status: "active",
    ...over,
  } as Event;
}

describe("live-music window — next week, not this week", () => {
  it("uses the next-week window rather than weekend-lookahead", () => {
    // 🚨 The old value collapsed to a single day on a Sunday release, which is
    // exactly when this theme publishes in the batch cadence.
    expect(THEMES["live-music"].dateFilter).toBe("next-week");
  });

  it("gives a full seven days from a Sunday release", () => {
    const w = computeDateWindow(THEMES["live-music"], RELEASE);
    const days = (Date.parse(w.end) - Date.parse(w.start)) / 86_400_000;
    expect(days).toBe(7);
    // Next Monday, not tomorrow.
    expect(w.start.slice(0, 10)).toBe("2026-09-07");
  });
});

/**
 * `isTicketNews` — the second door into the pool.
 *
 * Deliberately NOT a date-window widening: stretching the window to next April
 * would drag in every listing between here and there. This admits an event on
 * the strength of its TICKET state alone.
 */
describe("isTicketNews", () => {
  it("admits a concert whose tickets opened in the last 30 days", () => {
    expect(isTicketNews(ev({ id: "a", on_sale_at: "2026-08-28T04:00:00Z" }), RELEASE)).toBe(true);
  });

  it("admits a concert whose tickets have not opened yet", () => {
    // Bruno Mars' shape: releases 2026-09-11, plays 2027-04-12.
    expect(isTicketNews(ev({ id: "b", on_sale_at: "2026-09-11T04:00:00Z" }), RELEASE)).toBe(true);
  });

  it("rejects a release older than the window", () => {
    // Beyond 30 days it is no longer news — same threshold the site's
    // `just-on-sale` badge uses, so a card and a post cannot disagree.
    expect(isTicketNews(ev({ id: "c", on_sale_at: "2026-06-01T04:00:00Z" }), RELEASE)).toBe(false);
  });

  it("rejects an event with no release time captured", () => {
    // 🚨 null means "never read", NOT "just released". 26 of sportshub's music
    // events were null before #61, and admitting nulls would have pulled the
    // entire back catalogue into every post.
    expect(isTicketNews(ev({ id: "d", on_sale_at: null }), RELEASE)).toBe(false);
  });
});

describe("Sports Hub quota", () => {
  const sportshub = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ev({ id: `sh${i}`, source: "sportshub", title: `Arena show ${i}` }),
    );
  const sistic = (n: number) =>
    Array.from({ length: n }, (_, i) => ev({ id: `si${i}`, source: "sistic" }));

  it("fills Sports Hub events first, up to the quota", () => {
    // 40 sistic events all scoring the same: without the quota the sort order
    // decides, and sportshub's 6 would be lost among them.
    const picked = selectEvents(
      [...sistic(40), ...sportshub(6)],
      12,
      "value",
      "general",
      null,
      "live-music",
      RELEASE,
    );
    const shCount = picked.filter((e) => e.source === "sportshub").length;
    expect(shCount).toBe(6);
  });

  it("caps the reservation instead of letting one source take the post", () => {
    // 🚨 The reason this is a quota and not an exemption. 22 candidates into a
    // 17-slot post would be nearly the whole thing, including a postponed show
    // and a fan-swap meetup that is not a concert.
    const picked = selectEvents(
      [...sportshub(20), ...sistic(20)],
      17,
      "value",
      "general",
      null,
      "live-music",
      RELEASE,
    );
    const shCount = picked.filter((e) => e.source === "sportshub").length;
    expect(shCount).toBe(SPORTSHUB_QUOTA);
    // Other sources still get the remainder — this is priority, not exclusion.
    expect(picked.length).toBe(17);
    expect(picked.filter((e) => e.source !== "sportshub").length).toBe(17 - SPORTSHUB_QUOTA);
  });

  it("does not hold slots empty when Sports Hub has nothing to offer", () => {
    // A quota is a ceiling on priority, never a floor on representation.
    const picked = selectEvents(sistic(20), 12, "value", "general", null, "live-music", RELEASE);
    expect(picked.length).toBe(12);
  });

  it("bypasses the category cap for the reserved events", () => {
    // 🚨 THE ACTUAL BLOCKER, measured: 21 of sportshub's 22 future music
    // events have `category[0] === "music"`, and the cap admits 2 per
    // category. Without this the quota would silently deliver 2.
    const picked = selectEvents(sportshub(8), 12, "value", "general", null, "live-music", RELEASE);
    expect(picked.filter((e) => e.source === "sportshub").length).toBe(8);
  });

  it("leaves every other theme's selection untouched", () => {
    // 🚨 Scoped to `live-music` exactly as the keyword and just-on-sale lifts
    // are. Sports Hub priority is a claim about concerts; leaking it into
    // `family` or `weekend-essentials` would reorder pools where it means
    // nothing.
    //
    // Discriminates by SCORE, not by order: an earlier version asserted that
    // sportshub does not lead the list, which passed for the wrong reason —
    // every fixture event scored identically, so leading was just stable-sort
    // order rather than a reservation. Here the sistic events are strictly
    // higher-scoring, so a reservation is the only thing that could put
    // sportshub ahead of them.
    const strongSistic = Array.from({ length: 8 }, (_, i) =>
      ev({ id: `hi${i}`, source: "sistic", price_min: 500, title: `Big concert tour ${i}` }),
    );
    const weakSportshub = Array.from({ length: 8 }, (_, i) =>
      ev({ id: `lo${i}`, source: "sportshub", price_min: 10, title: `Minor ${i}` }),
    );

    const other = selectEvents(
      [...weakSportshub, ...strongSistic],
      4,
      "value",
      "general",
      null,
      "family",
      RELEASE,
    );
    // No reservation: the higher-scoring sistic events win on merit.
    expect(other.filter((e) => e.source === "sportshub").length).toBe(0);

    // Same pool on `live-music`: the reservation puts the WEAKER sportshub
    // events in regardless of score. That contrast is the scoping proof.
    const live = selectEvents(
      [...weakSportshub, ...strongSistic],
      4,
      "value",
      "general",
      null,
      "live-music",
      RELEASE,
    );
    expect(live.filter((e) => e.source === "sportshub").length).toBe(4);
  });
});

/**
 * The pool must actually ADMIT ticket-news events.
 *
 * `isTicketNews` and the quota are both pure functions and both green above —
 * but a predicate nothing calls changes nothing that ships. This is the seam
 * where the two halves meet.
 */
describe("live-music pool composition", () => {
  it("admits a ticket-news event that plays outside the window", () => {
    // Stray Kids' real shape: tickets opened 2026-09-02, plays 2027-03-06 —
    // six months past any seven-day window.
    const outside = ev({
      id: "sk",
      source: "sportshub",
      title: "Stray Kids World Tour",
      start_time: "2027-03-06T11:00:00Z",
      on_sale_at: "2026-09-02T02:00:00Z",
    });
    const nextWeek = ev({ id: "nw", start_time: "2026-09-09T12:00:00Z" });

    const picked = liveMusicPool([outside, nextWeek], RELEASE);
    expect(picked.map((e) => e.id).sort()).toEqual(["nw", "sk"]);
  });

  it("excludes an out-of-window event with no ticket news", () => {
    // 🚨 The boundary that keeps this from becoming "every future concert".
    // Same March date, but nothing happened with its tickets.
    const stale = ev({ id: "stale", start_time: "2027-03-06T11:00:00Z", on_sale_at: null });
    expect(liveMusicPool([stale], RELEASE)).toEqual([]);
  });

  it("excludes a ticket-news event whose show has already played", () => {
    // Tickets moved recently but the concert is over — nothing to act on.
    const past = ev({
      id: "past",
      start_time: "2026-08-01T12:00:00Z",
      on_sale_at: "2026-08-28T04:00:00Z",
    });
    expect(liveMusicPool([past], RELEASE)).toEqual([]);
  });
});
