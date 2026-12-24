import { describe, it, expect } from "vitest";
import { buildBreadcrumbSchema, buildEventSchema, escapeJsonLd } from "@/lib/seo/event-schema";
import { makeBareEvent as makeEvent } from "../../helpers/event";

describe("JSON-LD schema escaping", () => {
  it("escapes < characters to prevent script tag injection", () => {
    const json = JSON.stringify({ name: "test</script><script>alert(1)" });
    const escaped = escapeJsonLd(json);
    expect(escaped).not.toContain("<");
    expect(escaped).toContain("\\u003c");
  });

  it("escapes > characters", () => {
    const json = JSON.stringify({ name: "test>value" });
    const escaped = escapeJsonLd(json);
    expect(escaped).not.toContain(">");
    expect(escaped).toContain("\\u003e");
  });

  it("preserves valid JSON structure after escaping", () => {
    const json = JSON.stringify({ name: "a<b>c" });
    const escaped = escapeJsonLd(json);
    const parsed = JSON.parse(escaped);
    expect(parsed.name).toBe("a<b>c");
  });

  it("handles strings without < or > unchanged", () => {
    const json = JSON.stringify({ name: "Hello World", value: 42 });
    const escaped = escapeJsonLd(json);
    expect(escaped).toBe(json);
  });
});

describe("BreadcrumbListJsonLd schema", () => {
  it("produces BreadcrumbList schema with @context and @type", () => {
    const schema = buildBreadcrumbSchema("today");
    expect(schema["@context"]).toBe("https://schema.org");
    expect(schema["@type"]).toBe("BreadcrumbList");
  });

  it("generates 3-level breadcrumb for date+category page (Home -> Date -> Category)", () => {
    const schema = buildBreadcrumbSchema("today", "music");
    expect(schema.itemListElement).toHaveLength(3);
    expect(schema.itemListElement[0].name).toBe("Home");
    expect(schema.itemListElement[1].name).toBe("Today");
    expect(schema.itemListElement[2].name).toBe("Music & Nightlife");
  });

  it("generates 2-level breadcrumb for date-only page (Home -> Date)", () => {
    const schema = buildBreadcrumbSchema("weekend");
    expect(schema.itemListElement).toHaveLength(2);
    expect(schema.itemListElement[0].name).toBe("Home");
    expect(schema.itemListElement[1].name).toBe("This Weekend");
  });

  it("uses 1-based position numbering", () => {
    const schema = buildBreadcrumbSchema("today", "arts");
    expect(schema.itemListElement[0].position).toBe(1);
    expect(schema.itemListElement[1].position).toBe(2);
    expect(schema.itemListElement[2].position).toBe(3);
  });

  it("uses sgtoday.sg domain in breadcrumb URLs", () => {
    const schema = buildBreadcrumbSchema("today", "music");
    for (const item of schema.itemListElement) {
      expect(item.item).toContain("sgtoday.sg");
    }
  });

  it("maps date params to human labels (today->Today, weekend->This Weekend)", () => {
    const todaySchema = buildBreadcrumbSchema("today");
    expect(todaySchema.itemListElement[1].name).toBe("Today");

    const weekendSchema = buildBreadcrumbSchema("weekend");
    expect(weekendSchema.itemListElement[1].name).toBe("This Weekend");

    const nextWeekSchema = buildBreadcrumbSchema("next-week");
    expect(nextWeekSchema.itemListElement[1].name).toBe("Next Week");
  });

  it("maps category params to human labels (music->Music & Nightlife)", () => {
    const schema = buildBreadcrumbSchema("today", "music");
    expect(schema.itemListElement[2].name).toBe("Music & Nightlife");

    const artsSchema = buildBreadcrumbSchema("today", "arts");
    expect(artsSchema.itemListElement[2].name).toBe("Arts & Culture");

    const workshopsSchema = buildBreadcrumbSchema("today", "workshops");
    expect(workshopsSchema.itemListElement[2].name).toBe("Workshops & Classes");
  });

  it("home item links to https://sgtoday.sg", () => {
    const schema = buildBreadcrumbSchema("today");
    expect(schema.itemListElement[0].item).toBe("https://sgtoday.sg");
  });

  it("date item links to /events/{date}", () => {
    const schema = buildBreadcrumbSchema("weekend");
    expect(schema.itemListElement[1].item).toBe("https://sgtoday.sg/events/weekend");
  });

  it("category item links to /events/{date}/{category}", () => {
    const schema = buildBreadcrumbSchema("today", "food");
    expect(schema.itemListElement[2].item).toBe("https://sgtoday.sg/events/today/food");
  });
});

// I4 — when schedule_pattern is set on an Event, buildEventSchema MUST
// emit `eventSchedule` and OMIT `startDate` / `endDate` per schema.org
// canonical recurring-event modeling (F1.2 / F3.1).
describe("buildEventSchema schedule_pattern handling (I4)", () => {
  it("emits eventSchedule when schedule_pattern is set", () => {
    const event = makeEvent({
      schedule_pattern: {
        repeatFrequency: "P1W",
        byDay: ["TU", "TH"],
        startTime: "19:00",
        endTime: "21:00",
        scheduleTimezone: "Asia/Singapore",
      },
    });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema.eventSchedule).toEqual({
      "@type": "Schedule",
      repeatFrequency: "P1W",
      byDay: ["TU", "TH"],
      startTime: "19:00",
      endTime: "21:00",
      scheduleTimezone: "Asia/Singapore",
    });
  });

  it("omits startDate and endDate when schedule_pattern is set (F1.2 / F3.1)", () => {
    const event = makeEvent({
      end_time: "2026-12-31T22:00:00Z",
      schedule_pattern: {
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
        scheduleTimezone: "Asia/Singapore",
      },
    });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema).not.toHaveProperty("startDate");
    expect(schema).not.toHaveProperty("endDate");
  });

  it("keeps existing startDate/endDate behaviour when schedule_pattern is null", () => {
    const event = makeEvent({
      end_time: "2026-04-13T22:00:00Z",
      schedule_pattern: null,
    });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema.startDate).toBe("2026-04-13T10:00:00Z");
    expect(schema.endDate).toBe("2026-04-13T22:00:00Z");
    expect(schema).not.toHaveProperty("eventSchedule");
  });

  // Two sessions a day (#336): the pattern has the days, each row its own time.
  it("keeps startDate/endDate when the pattern has days and no time", () => {
    const event = makeEvent({
      end_time: "2026-04-13T22:00:00Z",
      schedule_pattern: { repeatFrequency: "P1W", byDay: ["SA", "SU"] },
    });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema.startDate).toBe("2026-04-13T10:00:00Z");
    expect(schema.endDate).toBe("2026-04-13T22:00:00Z");
    expect(schema).not.toHaveProperty("eventSchedule");
  });

  it("omits eventSchedule when schedule_pattern is null", () => {
    const event = makeEvent({ schedule_pattern: null });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema).not.toHaveProperty("eventSchedule");
  });
});

describe("buildEventSchema, the end of an event", () => {
  const dates = (event: Parameters<typeof makeEvent>[0]) => {
    const { startDate, endDate } = buildEventSchema(makeEvent(event));
    return { startDate, endDate };
  };
  const midnight = (day: string) => `${day}T00:00:00+08:00`;

  it("is the last day alone when the end has no clock (#182)", () => {
    expect(
      dates({
        source: "sentosa",
        start_time: midnight("2026-12-04"),
        end_time: midnight("2026-12-31"),
      }),
    ).toEqual({ startDate: midnight("2026-12-04"), endDate: "2026-12-31" });
    const run = { start_time: "2026-12-23T18:00:00+08:00", end_time: midnight("2026-12-30") };
    expect(dates({ source: "sistic", ...run }).endDate).toBe("2026-12-30");
  });

  it("is the midnight itself for a party until 12 am", () => {
    const party = { start_time: "2026-12-31T20:00:00+08:00", end_time: midnight("2027-01-01") };
    expect(dates({ source: "eventbrite", ...party }).endDate).toBe(midnight("2027-01-01"));
  });

  it("is the last day of a run of /concerts without a clock (#506)", () => {
    const days = ["2027-01-08", "2027-01-09", "2027-01-10"].map((day) => ({
      start_time: midnight(day),
      end_time: null,
    }));
    expect(dates({ source: "sportshub", ...days[0], _upcoming_performances: days })).toEqual({
      startDate: midnight("2027-01-08"),
      endDate: "2027-01-10",
    });
    expect(dates({ source: "sportshub", ...days[2] }).endDate).toBeUndefined();
  });

  it("is the end of the next night of a run with a clock, never one span over all nights", () => {
    const nights = ["16", "17"].map((day) => ({
      start_time: `2027-01-${day}T19:30:00+08:00`,
      end_time: `2027-01-${day}T22:00:00+08:00`,
    }));
    expect(dates({ source: "sistic", ...nights[0], _upcoming_performances: nights })).toEqual({
      startDate: nights[0].start_time,
      endDate: nights[0].end_time,
    });
    const open = nights.map((night) => ({ ...night, end_time: null }));
    expect(
      dates({ source: "sistic", ...open[0], _upcoming_performances: open }).endDate,
    ).toBeUndefined();
  });
});

describe("buildEventSchema — MusicEvent for concerts", () => {
  // schema.org/MusicEvent is a subtype of Event, so this is strictly more
  // specific markup, not a different contract — and it is what lets a concert
  // be eligible for music-specific rich results. Derived from `category`
  // rather than a new parameter: `buildPerformer` already keys off exactly
  // this condition, so a second switch could drift out of step with it and
  // emit a PerformingGroup performer on a plain Event.
  it("emits MusicEvent when the event is categorised as music", () => {
    const event = makeEvent({ category: ["music"] });
    const item = buildEventSchema(event);
    expect(item["@type"]).toBe("MusicEvent");
  });

  it("keeps plain Event for everything else", () => {
    const event = makeEvent({ category: ["arts"] });
    const item = buildEventSchema(event);
    expect(item["@type"]).toBe("Event");
  });

  // The two must stay in lockstep: a PerformingGroup performer on a plain
  // Event is the inconsistency a separate switch would eventually produce.
  it("emits MusicEvent exactly when it emits a performer", () => {
    for (const category of [["music"], ["arts"], ["music", "family"], []]) {
      const item = buildEventSchema(makeEvent({ category }));
      expect(item["@type"] === "MusicEvent").toBe(Object.hasOwn(item, "performer"));
    }
  });
});

describe("buildEventSchema — structural guard", () => {
  // 🚨 `buildEventSchema` has ONE production call site (json-ld.tsx) shared by
  // four page families — the home page, /exhibitions, events/[date] and
  // events/[date]/[category] — which together are 40 SSG surfaces. So any
  // edit here silently rewrites the structured data of the entire site, and
  // the site's structured data is not something a unit test naturally
  // notices. This snapshot makes such a change impossible to land by
  // accident: an intentional one updates it deliberately, an accidental one
  // shows up as a diff in review.
  it("emits a stable shape for a fully-populated event", () => {
    const event = makeEvent({
      title: "Some Concert",
      description: "An evening of music.",
      category: ["music"],
      is_free: false,
      is_sold_out: false,
      is_sold_out_known: true,
      price_min: 68,
      price_max: 188,
      ticket_url: "https://example.com/tickets",
      image_url: "https://example.com/i.jpg",
    });

    expect(buildEventSchema(event)).toMatchSnapshot();
  });

  it("emits a stable shape for an unchecked, price-less event", () => {
    const event = makeEvent({
      title: "Some Talk",
      category: ["arts"],
      is_free: false,
      is_sold_out: false,
      is_sold_out_known: false,
      price_min: null,
      price_max: null,
      ticket_url: null,
      image_url: null,
    });

    expect(buildEventSchema(event)).toMatchSnapshot();
  });
});
