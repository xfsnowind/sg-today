import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  safeParseEvent,
  looksLikePlaceholderInstant,
} from "../../src/lib/jsonld/jsonld-event-safe.js";

describe("looksLikePlaceholderInstant", () => {
  // A midnight instant 365+ days ahead of the clock is a placeholder, so the
  // clock is held: 03:00 SGT on 22 Dec 2026.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-21T19:00:00Z"), toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("flags 0001-01-01 sentinel", () => {
    expect(looksLikePlaceholderInstant("0001-01-01T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("0001-01-01")).toBe(true);
  });

  it("flags far-future placeholder years (>= 2099)", () => {
    expect(looksLikePlaceholderInstant("2099-01-01T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("2100-01-01")).toBe(true);
  });

  it("flags a midnight instant 365 or more days after now", () => {
    // The natgallery year-roll bug case: midnight ISO that's actually a
    // placeholder sitting > 1 year out.
    expect(looksLikePlaceholderInstant("2031-03-02T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("2031-03-02T00:00:00.000+08:00")).toBe(true);
  });

  it("returns false for valid concrete dates within a reasonable horizon", () => {
    expect(looksLikePlaceholderInstant("2026-01-15T19:30:00+08:00")).toBe(false);
    // Within ~1 year and a real timestamp: not a placeholder.
    expect(looksLikePlaceholderInstant("2027-06-15T19:30:00+08:00")).toBe(false);
    // A midnight instant inside the 365-day horizon is a date, not a placeholder.
    expect(looksLikePlaceholderInstant("2027-06-15T00:00:00+08:00")).toBe(false);
  });

  it("treats empty / missing / unparseable input as placeholder", () => {
    expect(looksLikePlaceholderInstant("")).toBe(true);
    expect(looksLikePlaceholderInstant("not-a-date")).toBe(true);
  });
});

describe("safeParseEvent", () => {
  it("parses a valid Event JSON-LD with all fields", () => {
    const raw = {
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Solo Event",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
      offers: {
        "@type": "Offer",
        price: 25,
        priceCurrency: "SGD",
      },
    };
    const parsed = safeParseEvent(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.type).toBe("Event");
    expect(parsed!.name).toBe("Solo Event");
    expect(parsed!.startDate).toBe("2026-05-01T10:00:00+08:00");
    expect(parsed!.endDate).toBe("2026-05-01T12:00:00+08:00");
    expect(parsed!.offers).not.toBeNull();
    expect(parsed!.offers!.price).toBe(25);
    expect(parsed!.offers!.priceCurrency).toBe("SGD");
    expect(parsed!.placeholderFlags).toEqual({});
  });

  it("sanitises endDate when it is a 2099+ placeholder", () => {
    // This is the natgallery year-roll bug pattern from CLAUDE.md.
    const raw = {
      "@type": "Event",
      name: "Long Run",
      startDate: "2026-03-02T00:00:00+08:00",
      endDate: "2099-01-01T00:00:00+08:00",
    };
    const parsed = safeParseEvent(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.endDate).toBeNull();
    expect(parsed!.placeholderFlags.endYearFuture).toBe(true);
  });

  it("sanitises startDate when it is the 0001-01-01 sentinel", () => {
    const raw = {
      "@type": "Festival",
      name: "Heritage Programme",
      startDate: "0001-01-01T00:00:00+08:00",
      endDate: "0001-01-01T00:00:00+08:00",
    };
    const parsed = safeParseEvent(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.startDate).toBeNull();
    expect(parsed!.endDate).toBeNull();
    expect(parsed!.placeholderFlags.startYearFuture).toBe(true);
    expect(parsed!.placeholderFlags.endYearFuture).toBe(true);
  });

  it("returns null for non-Event @type", () => {
    expect(safeParseEvent({ "@type": "Organization", name: "NGS" })).toBeNull();
    expect(safeParseEvent({ "@type": "WebPage", name: "About" })).toBeNull();
    expect(safeParseEvent({ "@type": "Product", name: "Ticket" })).toBeNull();
  });

  it("descends into @graph wrappers to find an Event", () => {
    const raw = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "Organization", name: "Org" },
        {
          "@type": "Event",
          name: "Inside Graph",
          startDate: "2026-01-01T00:00:00+08:00",
          endDate: "2026-01-01T23:59:00+08:00",
        },
      ],
    };
    const parsed = safeParseEvent(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe("Inside Graph");
  });

  it("returns the EventSeries with subEvents preserved", () => {
    const raw = {
      "@type": "EventSeries",
      name: "Tour",
      subEvent: [
        {
          "@type": "MusicEvent",
          name: "London",
          startDate: "2026-05-01T19:00:00+01:00",
          endDate: "2026-05-01T22:00:00+01:00",
        },
        {
          "@type": "MusicEvent",
          name: "Singapore",
          startDate: "2026-06-01T19:00:00+08:00",
          endDate: "2026-06-01T22:00:00+08:00",
        },
      ],
    };
    const parsed = safeParseEvent(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.type).toBe("EventSeries");
    expect(parsed!.subEvent).not.toBeNull();
    expect(parsed!.subEvent!).toHaveLength(2);
    expect(parsed!.subEvent![0].name).toBe("London");
    expect(parsed!.subEvent![1].name).toBe("Singapore");
  });

  it("accepts offers as either an object or an array", () => {
    const objectForm = {
      "@type": "Event",
      name: "Object Offers",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
      offers: { price: 30, priceCurrency: "SGD" },
    };
    const arrayForm = {
      "@type": "Event",
      name: "Array Offers",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
      offers: [
        { price: 30, priceCurrency: "SGD" },
        { price: 50, priceCurrency: "SGD" },
      ],
    };
    const aggregateForm = {
      "@type": "Event",
      name: "Aggregate Offers",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
      offers: {
        "@type": "AggregateOffer",
        lowPrice: 30,
        highPrice: 80,
        priceCurrency: "SGD",
      },
    };
    expect(safeParseEvent(objectForm)!.offers!.price).toBe(30);
    expect(safeParseEvent(arrayForm)!.offers!.price).toBe(30);
    const agg = safeParseEvent(aggregateForm)!.offers!;
    expect(agg.lowPrice).toBe(30);
    expect(agg.highPrice).toBe(80);
  });

  it("recognises subclassed event @type strings (MusicEvent, SportsEvent, Festival)", () => {
    const music = safeParseEvent({
      "@type": "MusicEvent",
      name: "Concert",
      startDate: "2026-05-01T20:00:00+08:00",
      endDate: "2026-05-01T22:00:00+08:00",
    });
    expect(music?.type).toBe("MusicEvent");

    const sports = safeParseEvent({
      "@type": "SportsEvent",
      name: "Match",
      startDate: "2026-05-01T15:00:00+08:00",
      endDate: "2026-05-01T17:00:00+08:00",
    });
    expect(sports?.type).toBe("SportsEvent");

    const festival = safeParseEvent({
      "@type": "Festival",
      name: "Fest",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-07T20:00:00+08:00",
    });
    expect(festival?.type).toBe("Festival");
  });

  it("accepts @type as an array containing 'Event'", () => {
    const parsed = safeParseEvent({
      "@type": ["Event", "ExhibitionEvent"],
      name: "Array Type",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.type).toBe("Event");
  });

  it("propagates isAccessibleForFree", () => {
    const parsed = safeParseEvent({
      "@type": "Event",
      name: "Free One",
      startDate: "2026-05-01T10:00:00+08:00",
      endDate: "2026-05-01T12:00:00+08:00",
      isAccessibleForFree: true,
    });
    expect(parsed!.isAccessibleForFree).toBe(true);
  });

  it("returns null for null / non-object input", () => {
    expect(safeParseEvent(null)).toBeNull();
    expect(safeParseEvent(undefined)).toBeNull();
    expect(safeParseEvent("Event")).toBeNull();
    expect(safeParseEvent(42)).toBeNull();
  });

  it("returns null when name+startDate are both missing on an Event-typed node", () => {
    // We still need *some* identifying information — purely empty Event nodes
    // are not useful.
    expect(safeParseEvent({ "@type": "Event" })).toBeNull();
  });
});
