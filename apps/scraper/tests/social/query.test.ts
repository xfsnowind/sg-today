import { describe, it, expect } from "vitest";
import {
  formatEventTime,
  formatEventPrice,
  toSelectedEvent,
} from "../../src/social/event-facts.js";
import { scoreEvent } from "../../src/social/score.js";
import { selectEvents } from "../../src/social/select.js";
import type { Event } from "@sg-today/types";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Test Event",
    description: null,
    language: "en",
    start_time: "2026-04-25T19:30:00+08:00",
    end_time: "2026-04-25T21:30:00+08:00",
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    ticket_url: null,
    image_url: null,
    source: "test",
    source_id: "t1",
    source_url: "https://example.com",
    status: "active",
    created_at: "2026-04-20T00:00:00Z",
    updated_at: "2026-04-20T00:00:00Z",
    raw_date_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    venue: {
      id: "v1",
      name: "Test Venue",
      address: null,
      area: null,
      location: null,
      website: null,
    },
    _occurrence_date: "",
    _occurrences: [],
    ...overrides,
  } as Event;
}

describe("scoreEvent", () => {
  it("scores higher for events with images", () => {
    const withImg = makeEvent({ image_url: "https://example.com/img.jpg" });
    const noImg = makeEvent({ image_url: null });
    expect(scoreEvent(withImg)).toBeGreaterThan(scoreEvent(noImg));
  });

  it("scores higher for free events under default (free) bias", () => {
    const free = makeEvent({ is_free: true });
    const paid = makeEvent({ is_free: false, price_min: 50 });
    expect(scoreEvent(free)).toBeGreaterThan(scoreEvent(paid));
  });

  it("scores higher for well-known venues", () => {
    const known = makeEvent({
      venue: {
        id: "v1",
        name: "Esplanade",
        address: null,
        area: null,
        location: null,
        website: null,
      },
    });
    const unknown = makeEvent({
      venue: {
        id: "v2",
        name: "Random CC",
        address: null,
        area: null,
        location: null,
        website: null,
      },
    });
    expect(scoreEvent(known)).toBeGreaterThan(scoreEvent(unknown));
  });

  describe("with valueBias: 'value'", () => {
    it("scores paid signature-venue events above free unknown-venue events", () => {
      const paidConcert = makeEvent({
        is_free: false,
        price_min: 80,
        venue: {
          id: "v1",
          name: "Esplanade",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      });
      const freeMeetup = makeEvent({
        is_free: true,
        venue: {
          id: "v2",
          name: "Bukit Timah Hill",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      });
      expect(scoreEvent(paidConcert, "value")).toBeGreaterThan(scoreEvent(freeMeetup, "value"));
    });

    it("scores higher-priced events above lower-priced equivalents", () => {
      const headliner = makeEvent({ is_free: false, price_min: 150 });
      const cheap = makeEvent({ is_free: false, price_min: 15 });
      expect(scoreEvent(headliner, "value")).toBeGreaterThan(scoreEvent(cheap, "value"));
    });

    // #869: 2006240100146, a party with free entry and drinks for 35.85.
    it("scores an event by its paid ticket when it has a free one too", () => {
      const paid = { is_free: false, price_max: 35.85, source: "eventbrite" };
      const both = makeEvent({ ...paid, price_min: 0 });
      const paidOnly = makeEvent({ ...paid, price_min: 35.85 });
      expect(scoreEvent(both, "value")).toBe(scoreEvent(paidOnly, "value"));
    });
  });

  describe("with valueBias: 'balanced'", () => {
    it("gives free events a small tie-breaker boost (+1) over equivalent paid events", () => {
      // Free is a SOFT signal across every bias. Under "balanced" it nudges
      // free events ahead by 1 so when everything else (photo / venue) is equal
      // the free pick wins the slot. Paid marquee picks with stronger signals
      // can still outscore. See docs/marketing/strategy/overview.md
      // "Free is a soft signal, never a hard filter".
      const free = makeEvent({ is_free: true });
      const paid = makeEvent({ is_free: false, price_min: 30 });
      expect(scoreEvent(free, "balanced")).toBe(scoreEvent(paid, "balanced") + 1);
    });

    it("never excludes paid events under balanced bias", () => {
      const paid = makeEvent({ is_free: false, price_min: 30 });
      expect(scoreEvent(paid, "balanced")).toBeGreaterThanOrEqual(0);
    });
  });

  describe("audience: 'cn' bonus", () => {
    it("boosts CJK-titled events for cn audience", () => {
      const cjk = makeEvent({ title: "余天《歌王之王》2026 演唱会" });
      const plain = makeEvent({ title: "Random Local Meetup" });
      expect(scoreEvent(cjk, "value", "cn")).toBeGreaterThan(scoreEvent(plain, "value", "cn"));
    });

    it("boosts K-pop / world-tour titles for cn audience", () => {
      const kpop = makeEvent({
        title: "IVE WORLD TOUR <SHOW WHAT I AM> IN SINGAPORE",
        is_free: false,
        price_min: 188,
      });
      const random = makeEvent({
        title: "Indie Acoustic Night",
        is_free: false,
        price_min: 188,
      });
      expect(scoreEvent(kpop, "value", "cn")).toBeGreaterThan(scoreEvent(random, "value", "cn"));
    });

    it("does not change scores for general audience", () => {
      const cjk = makeEvent({ title: "新加坡盆景体验" });
      const plain = makeEvent({ title: "Garden Walk" });
      expect(scoreEvent(cjk, "value", "general")).toBe(scoreEvent(plain, "value", "general"));
    });

    it("stacks on top of free bias for cn audience", () => {
      const cjkFree = makeEvent({ title: "中文活动", is_free: true });
      const plainFree = makeEvent({ title: "English Event", is_free: true });
      expect(scoreEvent(cjkFree, "free", "cn")).toBeGreaterThan(
        scoreEvent(plainFree, "free", "cn"),
      );
    });
  });
});

describe("selectEvents", () => {
  it("returns at most maxEvents events", () => {
    const events = Array.from({ length: 20 }, (_, i) =>
      makeEvent({ id: String(i), source_id: String(i), image_url: "https://img.jpg" }),
    );
    const selected = selectEvents(events, 8);
    expect(selected).toHaveLength(8);
  });

  it("excludes sold-out events", () => {
    const events = [
      makeEvent({ id: "1", source_id: "1", is_sold_out: true, image_url: "https://img.jpg" }),
      makeEvent({ id: "2", source_id: "2", is_sold_out: false, image_url: "https://img.jpg" }),
    ];
    const selected = selectEvents(events, 8);
    expect(selected.every((e) => !e.is_sold_out)).toBe(true);
  });

  it("excludes events without images", () => {
    const events = [
      makeEvent({ id: "1", source_id: "1", image_url: null, title: "No Image" }),
      makeEvent({ id: "2", source_id: "2", image_url: "https://img.jpg", title: "Has Image" }),
    ];
    const selected = selectEvents(events, 8);
    expect(selected).toHaveLength(1);
    expect(selected[0].title).toBe("Has Image");
  });
});

describe("formatEventTime", () => {
  it("formats a time with day and hour", () => {
    const result = formatEventTime("2026-04-25T19:30:00+08:00");
    expect(result).toContain("Sat");
    expect(result).toContain("7:30");
  });

  // #897: "ONE Countdown 2027" and two Sentosa parties are stored at SGT
  // midnight because their hour is unknown, and the slides read "12:00 am".
  it("prints no clock time for a listing that has none", () => {
    expect(formatEventTime("2026-12-31T00:00:00+08:00", "zh")).toBe("Thu, 时间见官网");
    expect(formatEventTime("2026-12-31T00:00:00+08:00")).toBe("Thu, see official page for time");
    expect(formatEventTime("2026-12-31T00:30:00+08:00", "zh")).toBe("Thu, 12:30 am");
  });
});

// `time` is weekday + clock only ("Sat, 7:00 pm") — enough for a week-scoped
// theme, useless for live-music, whose window runs months out: on the
// 2026-10-01 batch every concert slide read "Sat · 7:00 pm" with no date,
// Oct 2026 through Apr 2027. The selected event must carry the instant so a
// renderer can print the date.
describe("toSelectedEvent", () => {
  it("carries the ISO start_time alongside the weekday-only time", () => {
    const sel = toSelectedEvent(makeEvent({ start_time: "2026-10-24T19:00:00+08:00" }));
    expect(sel.start_time).toBe("2026-10-24T19:00:00+08:00");
    expect(sel.time).toContain("Sat");
  });
});

describe("formatEventPrice", () => {
  it("returns Free for free events", () => {
    expect(formatEventPrice(true, null, null)).toBe("Free");
  });

  it("returns price range", () => {
    expect(formatEventPrice(false, 20, 80)).toBe("$20–$80");
  });

  it("returns single price", () => {
    expect(formatEventPrice(false, 50, 50)).toBe("$50");
  });

  // 2026-10-06 tech posts printed "$9–$53" for an Eventbrite event priced in
  // USD — a Singapore reader takes a bare "$" as SGD.
  it("names a non-SGD currency", () => {
    expect(formatEventPrice(false, 9, 53, "USD")).toBe("US$9–US$53");
    expect(formatEventPrice(false, 7, 7, "AUD")).toBe("A$7");
    expect(formatEventPrice(false, 10, 20, "EUR")).toBe("€10–€20");
    expect(formatEventPrice(false, 300, 300, "THB")).toBe("THB 300");
  });

  // 2026-10-07 family posts printed "$29–$52.2".
  it("prints a fractional amount with two decimals", () => {
    expect(formatEventPrice(false, 29, 52.2)).toBe("$29–$52.20");
    expect(formatEventPrice(false, 12.5, 12.5)).toBe("$12.50");
  });

  // #869: "$0–$19" hides that a reader can get in for nothing.
  it("names the free ticket beside the dearest paid one", () => {
    expect(formatEventPrice(false, 0, 19, "SGD", "eventbrite")).toBe("Free – $19");
    expect(formatEventPrice(false, 0, 35.5, "USD", "eventbrite")).toBe("Free – US$35.50");
  });

  // onepa's 0 can be the rate of a toddler: a pedal boat for hire was 0 to 12.
  it("calls no ticket free when the source does not say whose price the 0 is", () => {
    expect(formatEventPrice(false, 0, 12, "SGD", "onepa")).toBe("$0–$12");
    expect(formatEventPrice(false, null, 12, "SGD", "onepa")).toBe("Up to $12");
  });

  it("keeps the bare $ for SGD or an unknown currency", () => {
    expect(formatEventPrice(false, 20, 80, "SGD")).toBe("$20–$80");
    expect(formatEventPrice(false, 20, 80, null)).toBe("$20–$80");
  });
});
