import { describe, it, expect } from "vitest";
import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Event } from "@sg-today/types";
import { buildEventSchema, escapeJsonLd, buildBreadcrumbSchema } from "@/lib/event-utils";
import {
  CollectionPageJsonLd,
  DatasetJsonLd,
  EventListJsonLd,
  FAQPageJsonLd,
  PersonJsonLd,
  WebsiteJsonLd,
} from "@/components/json-ld";

/**
 * Tests for the JSON-LD schema-building and serialization logic.
 * buildEventSchema() and escapeJsonLd() are extracted to lib/event-utils.ts
 * and used by components/json-ld.tsx.
 */

// Mirrors the WebsiteJsonLd component's static schema
function buildWebsiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "SG Today",
    url: "https://sgtoday.sg",
    inLanguage: "en-SG",
    description: "Discover events happening today across Singapore",
    publisher: { "@id": "https://sgtoday.sg/#organization" },
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: "https://sgtoday.sg/?search={search_term_string}",
      },
      "query-input": "required name=search_term_string",
    },
  };
}

// Mirrors the EventListJsonLd component's schema, using the real buildEventSchema
function buildEventListSchema(events: Event[], pageTitle: string) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: pageTitle,
    itemListElement: events.slice(0, 10).map((event, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: buildEventSchema(event),
    })),
  };
}

// --- Test data factory ---

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "test-1",
    title: "Test Event",
    description: "A test event",
    language: "en",
    start_time: "2026-04-13T10:00:00Z",
    end_time: null,
    venue_id: null,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "test",
    source_id: "test-1",
    source_url: null,
    status: "active",
    created_at: "2026-04-12T00:00:00Z",
    updated_at: "2026-04-12T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: null,
    ...overrides,
  };
}

// --- Tests ---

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

describe("WebsiteJsonLd schema", () => {
  const schema = buildWebsiteSchema();

  it("has correct @context and @type", () => {
    expect(schema["@context"]).toBe("https://schema.org");
    expect(schema["@type"]).toBe("WebSite");
  });

  it("includes site name and URL", () => {
    expect(schema.name).toBe("SG Today");
    expect(schema.url).toBe("https://sgtoday.sg");
  });

  it("includes description", () => {
    expect(schema.description).toBe("Discover events happening today across Singapore");
  });

  it("includes SearchAction potential action", () => {
    expect(schema.potentialAction["@type"]).toBe("SearchAction");
    expect(schema.potentialAction.target["@type"]).toBe("EntryPoint");
    expect(schema.potentialAction.target.urlTemplate).toContain("{search_term_string}");
    expect(schema.potentialAction["query-input"]).toBe("required name=search_term_string");
  });
});

describe("EventListJsonLd schema", () => {
  describe("basic structure", () => {
    it("has correct @context and @type", () => {
      const schema = buildEventListSchema([], "Today's Events");
      expect(schema["@context"]).toBe("https://schema.org");
      expect(schema["@type"]).toBe("ItemList");
    });

    it("uses the provided pageTitle as name", () => {
      const schema = buildEventListSchema([], "Weekend Events");
      expect(schema.name).toBe("Weekend Events");
    });

    it("produces empty itemListElement for no events", () => {
      const schema = buildEventListSchema([], "Empty");
      expect(schema.itemListElement).toEqual([]);
    });
  });

  describe("event slicing", () => {
    it("includes all events when fewer than 10", () => {
      const events = Array.from({ length: 5 }, (_, i) =>
        makeEvent({ id: `e-${i}`, title: `Event ${i}`, source_id: `e-${i}` }),
      );
      const schema = buildEventListSchema(events, "Test");
      expect(schema.itemListElement).toHaveLength(5);
    });

    it("slices to maximum 10 events", () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeEvent({ id: `e-${i}`, title: `Event ${i}`, source_id: `e-${i}` }),
      );
      const schema = buildEventListSchema(events, "Test");
      expect(schema.itemListElement).toHaveLength(10);
    });

    it("preserves order when slicing (first 10, not last 10)", () => {
      const events = Array.from({ length: 12 }, (_, i) =>
        makeEvent({ id: `e-${i}`, title: `Event ${i}`, source_id: `e-${i}` }),
      );
      const schema = buildEventListSchema(events, "Test");
      expect(schema.itemListElement[0].item.name).toBe("Event 0");
      expect(schema.itemListElement[9].item.name).toBe("Event 9");
    });
  });

  describe("ListItem structure", () => {
    it("uses correct @type and 1-based position", () => {
      const events = [makeEvent(), makeEvent({ id: "e-2", source_id: "e-2" })];
      const schema = buildEventListSchema(events, "Test");
      expect(schema.itemListElement[0]["@type"]).toBe("ListItem");
      expect(schema.itemListElement[0].position).toBe(1);
      expect(schema.itemListElement[1].position).toBe(2);
    });

    it("maps event title to item name", () => {
      const event = makeEvent({ title: "Jazz Night at Clarke Quay" });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.name).toBe("Jazz Night at Clarke Quay");
    });

    it("maps start_time to startDate", () => {
      const event = makeEvent({ start_time: "2026-04-15T19:00:00Z" });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.startDate).toBe("2026-04-15T19:00:00Z");
    });

    it("sets item @type to Event", () => {
      const schema = buildEventListSchema([makeEvent()], "Test");
      expect(schema.itemListElement[0].item["@type"]).toBe("Event");
    });
  });

  describe("end_time handling", () => {
    it("includes endDate when end_time is present", () => {
      const event = makeEvent({ end_time: "2026-04-13T18:00:00Z" });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.endDate).toBe("2026-04-13T18:00:00Z");
    });

    it("omits endDate when end_time is null", () => {
      const event = makeEvent({ end_time: null });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item).not.toHaveProperty("endDate");
    });
  });

  describe("venue handling", () => {
    it("uses venue name when venue is present", () => {
      const event = makeEvent({
        venue: {
          id: "v1",
          name: "Esplanade",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      });
      const schema = buildEventListSchema([event], "Test");
      const location = schema.itemListElement[0].item.location;
      expect(location.name).toBe("Esplanade");
      expect(location["@type"]).toBe("Place");
    });

    it("defaults to 'Singapore' when venue is null", () => {
      const event = makeEvent({ venue: null });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.location.name).toBe("Singapore");
    });

    it("defaults to 'Singapore' when venue is undefined", () => {
      const event = makeEvent();
      // Remove venue property entirely
      delete (event as unknown as Record<string, unknown>).venue;
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.location.name).toBe("Singapore");
    });

    it("always includes PostalAddress with addressCountry SG", () => {
      const event = makeEvent();
      const schema = buildEventListSchema([event], "Test");
      const address = schema.itemListElement[0].item.location.address;
      expect(address["@type"]).toBe("PostalAddress");
      expect(address.addressCountry).toBe("SG");
    });
  });

  describe("source_url handling", () => {
    it("includes url when source_url is present", () => {
      const event = makeEvent({ source_url: "https://example.com/event" });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item.url).toBe("https://example.com/event");
    });

    it("omits url when source_url is null", () => {
      const event = makeEvent({ source_url: null });
      const schema = buildEventListSchema([event], "Test");
      expect(schema.itemListElement[0].item).not.toHaveProperty("url");
    });
  });

  describe("free event handling", () => {
    it("includes isAccessibleForFree and offers when event is free", () => {
      // `is_sold_out_known` matters here: InStock is a TRUE statement for a
      // free event whose source reported availability, and the point of the
      // three-state change is that it is not asserted otherwise.
      const event = makeEvent({ is_free: true, is_sold_out_known: true });
      const schema = buildEventListSchema([event], "Test");
      const item = schema.itemListElement[0].item;
      expect(item.isAccessibleForFree).toBe(true);
      expect(item.offers).toEqual({
        "@type": "Offer",
        price: 0,
        priceCurrency: "SGD",
        availability: "https://schema.org/InStock",
      });
    });

    // 🚨 `availability` is OPTIONAL in schema.org, so OMITTING it is how you
    // say "unknown". An unconditional InStock is an active false claim to
    // crawlers: 13 of 16 scrapers hardcode `is_sold_out = false` without ever
    // checking. That is the same failure the UI badge avoids by gating on
    // `is_sold_out_known`, and leaving JSON-LD unconditional would reproduce
    // it one layer down — honest on screen, lying in the markup.
    it("omits availability when no source ever checked", () => {
      const event = makeEvent({ is_free: true, is_sold_out_known: false });
      const item = buildEventListSchema([event], "Test").itemListElement[0].item;
      expect(item.offers).not.toHaveProperty("availability");
    });

    it("claims InStock only when a source actually reported availability", () => {
      const event = makeEvent({ is_free: true, is_sold_out: false, is_sold_out_known: true });
      const item = buildEventListSchema([event], "Test").itemListElement[0].item;
      expect(item.offers).toMatchObject({ availability: "https://schema.org/InStock" });
    });

    it("reports SoldOut when a source observed it", () => {
      const event = makeEvent({ is_free: true, is_sold_out: true, is_sold_out_known: true });
      const item = buildEventListSchema([event], "Test").itemListElement[0].item;
      expect(item.offers).toMatchObject({ availability: "https://schema.org/SoldOut" });
    });

    it("omits isAccessibleForFree and offers when event is not free", () => {
      const event = makeEvent({ is_free: false });
      const schema = buildEventListSchema([event], "Test");
      const item = schema.itemListElement[0].item;
      expect(item).not.toHaveProperty("isAccessibleForFree");
      expect(item).not.toHaveProperty("offers");
    });
  });

  describe("static schema fields", () => {
    it("includes eventStatus as EventScheduled", () => {
      const schema = buildEventListSchema([makeEvent()], "Test");
      expect(schema.itemListElement[0].item.eventStatus).toBe("https://schema.org/EventScheduled");
    });

    it("includes eventAttendanceMode as OfflineEventAttendanceMode", () => {
      const schema = buildEventListSchema([makeEvent()], "Test");
      expect(schema.itemListElement[0].item.eventAttendanceMode).toBe(
        "https://schema.org/OfflineEventAttendanceMode",
      );
    });

    it("includes organizer with pretty source name and url", () => {
      const event = makeEvent({ source: "eventbrite" });
      const schema = buildEventListSchema([event], "Test");
      const organizer = schema.itemListElement[0].item.organizer;
      expect(organizer["@type"]).toBe("Organization");
      expect(organizer.name).toBe("Eventbrite");
      expect(organizer.url).toBe("https://www.eventbrite.sg");
    });

    it("falls back to raw slug when source is unknown", () => {
      const event = makeEvent({ source: "test" });
      const schema = buildEventListSchema([event], "Test");
      const organizer = schema.itemListElement[0].item.organizer;
      expect(organizer.name).toBe("test");
      expect(organizer).not.toHaveProperty("url");
    });
  });

  describe("combined conditional fields", () => {
    it("includes all optional fields when all are present", () => {
      const event = makeEvent({
        end_time: "2026-04-13T22:00:00Z",
        source_url: "https://sistic.com.sg/event/123",
        is_free: true,
        venue: {
          id: "v1",
          name: "National Gallery",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      });
      const schema = buildEventListSchema([event], "Test");
      const item = schema.itemListElement[0].item;
      expect(item.endDate).toBe("2026-04-13T22:00:00Z");
      expect(item.url).toBe("https://sistic.com.sg/event/123");
      expect(item.isAccessibleForFree).toBe(true);
      expect(item.location.name).toBe("National Gallery");
    });

    it("omits all optional fields when none are present", () => {
      const event = makeEvent({
        end_time: null,
        source_url: null,
        is_free: false,
        venue: null,
      });
      const schema = buildEventListSchema([event], "Test");
      const item = schema.itemListElement[0].item;
      expect(item).not.toHaveProperty("endDate");
      expect(item).not.toHaveProperty("url");
      expect(item).not.toHaveProperty("isAccessibleForFree");
      expect(item).not.toHaveProperty("offers");
      expect(item.location.name).toBe("Singapore");
    });
  });

  describe("full serialization round-trip", () => {
    it("produces valid JSON from a realistic event list", () => {
      const events = [
        makeEvent({
          title: "Live Music <Unplugged>",
          is_free: true,
          source_url: "https://example.com",
          end_time: "2026-04-13T23:00:00Z",
          venue: {
            id: "v1",
            name: "Clarke Quay",
            address: null,
            area: null,
            location: null,
            website: null,
          },
        }),
      ];
      const schema = buildEventListSchema(events, "Tonight's Events");
      const serialized = escapeJsonLd(JSON.stringify(schema));

      // Should not contain raw < or >
      expect(serialized).not.toContain("<");
      expect(serialized).not.toContain(">");

      // Should be valid JSON that parses correctly
      const parsed = JSON.parse(serialized);
      expect(parsed["@type"]).toBe("ItemList");
      expect(parsed.itemListElement[0].item.name).toBe("Live Music <Unplugged>");
    });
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

// ---------------------------------------------------------------------------
// Helper — extract the JSON-LD payload from a rendered <script type="application/ld+json">
// produced by one of the JsonLd components above.
// ---------------------------------------------------------------------------

function extractJsonLd(node: React.ReactElement): Record<string, unknown> {
  const html = renderToStaticMarkup(node);
  // dangerouslySetInnerHTML output sits between the opening and closing tags
  const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error("No JSON-LD script tag rendered");
  // escapeJsonLd replaces < and > with their unicode escapes; un-escape so
  // JSON.parse sees the original characters back. Real browsers do this
  // automatically when the script body is read.
  const raw = match[1].replace(/\\u003c/g, "<").replace(/\\u003e/g, ">");
  return JSON.parse(raw) as Record<string, unknown>;
}

describe("EventListJsonLd component (rendered output)", () => {
  it("omits dateModified when no events have updated_at (#109)", () => {
    const schema = extractJsonLd(EventListJsonLd({ events: [], pageTitle: "Empty Cell" }));
    expect(schema).not.toHaveProperty("dateModified");
  });

  it("omits dateModified when no event has a parseable updated_at (#109)", () => {
    const events = [
      makeEvent({ updated_at: null as unknown as string }),
      makeEvent({ updated_at: "not-a-date" }),
    ];
    const schema = extractJsonLd(EventListJsonLd({ events, pageTitle: "Junk" }));
    expect(schema).not.toHaveProperty("dateModified");
  });

  it("emits dateModified when at least one event carries a real timestamp", () => {
    const events = [makeEvent({ updated_at: "2026-04-13T10:00:00Z" })];
    const schema = extractJsonLd(EventListJsonLd({ events, pageTitle: "Real" }));
    expect(schema.dateModified).toBe("2026-04-13T10:00:00.000Z");
  });

  it("uses the newest updated_at across the event list", () => {
    const events = [
      makeEvent({ id: "e-1", source_id: "e-1", updated_at: "2026-04-10T00:00:00Z" }),
      makeEvent({ id: "e-2", source_id: "e-2", updated_at: "2026-04-13T05:30:00Z" }),
      makeEvent({ id: "e-3", source_id: "e-3", updated_at: "2026-04-12T00:00:00Z" }),
    ];
    const schema = extractJsonLd(EventListJsonLd({ events, pageTitle: "Multi" }));
    expect(schema.dateModified).toBe("2026-04-13T05:30:00.000Z");
  });

  it("emits Speakable specification covering the H1 + data-speakable paragraph (#102)", () => {
    const schema = extractJsonLd(EventListJsonLd({ events: [], pageTitle: "Speakable" }));
    expect(schema.speakable).toEqual({
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "p[data-speakable]"],
    });
  });

  it("uses CollectionPage as the top-level @type", () => {
    const schema = extractJsonLd(EventListJsonLd({ events: [], pageTitle: "x" }));
    expect(schema["@type"]).toBe("CollectionPage");
  });
});

describe("CollectionPageJsonLd component", () => {
  it("emits Speakable specification for the page H1 + lede (#102)", () => {
    const schema = extractJsonLd(
      CollectionPageJsonLd({
        url: "https://sgtoday.sg/exhibitions",
        name: "Exhibitions",
        description: "All exhibitions",
        itemCount: 12,
      }),
    );
    expect(schema.speakable).toEqual({
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "p[data-speakable]"],
    });
  });

  it("threads name/description/url through to the schema", () => {
    const schema = extractJsonLd(
      CollectionPageJsonLd({
        url: "https://sgtoday.sg/exhibitions",
        name: "Exhibitions",
        description: "All exhibitions",
        itemCount: 12,
      }),
    );
    expect(schema.name).toBe("Exhibitions");
    expect(schema.description).toBe("All exhibitions");
    expect(schema.url).toBe("https://sgtoday.sg/exhibitions");
  });
});

describe("PersonJsonLd component (#104)", () => {
  it("emits a Person schema with @id matching the Organization.founder ref", () => {
    const schema = extractJsonLd(PersonJsonLd());
    expect(schema["@type"]).toBe("Person");
    expect(schema["@id"]).toBe("https://sgtoday.sg/#founder");
  });

  it("references the Organization via worksFor", () => {
    const schema = extractJsonLd(PersonJsonLd());
    expect(schema.worksFor).toEqual({ "@id": "https://sgtoday.sg/#organization" });
  });
});

describe("DatasetJsonLd component (#112)", () => {
  it("emits a Dataset schema with the canonical @id", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    expect(schema["@type"]).toBe("Dataset");
    expect(schema["@id"]).toBe("https://sgtoday.sg/#dataset");
  });

  it("wraps /feed.xml as an RSS distribution", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    const distribution = schema.distribution as Array<Record<string, unknown>>;
    const feed = distribution.find((d) => d.contentUrl === "https://sgtoday.sg/feed.xml");
    expect(feed).toBeDefined();
    expect(feed?.encodingFormat).toBe("application/rss+xml");
  });

  it("wraps /data-sources.txt as a flat-text distribution", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    const distribution = schema.distribution as Array<Record<string, unknown>>;
    const sources = distribution.find(
      (d) => d.contentUrl === "https://sgtoday.sg/data-sources.txt",
    );
    expect(sources).toBeDefined();
    expect(sources?.encodingFormat).toBe("text/plain");
  });

  it("declares Singapore as the spatial coverage", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    expect(schema.spatialCoverage).toEqual({ "@type": "Place", name: "Singapore" });
  });

  it("declares isAccessibleForFree=true so Google Dataset Search marks it as open", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    expect(schema.isAccessibleForFree).toBe(true);
  });

  it("links creator + publisher to the Organization @id", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    expect(schema.creator).toEqual({ "@id": "https://sgtoday.sg/#organization" });
    expect(schema.publisher).toEqual({ "@id": "https://sgtoday.sg/#organization" });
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

  it("omits eventSchedule when schedule_pattern is null", () => {
    const event = makeEvent({ schedule_pattern: null });
    const schema = buildEventSchema(event) as Record<string, unknown>;
    expect(schema).not.toHaveProperty("eventSchedule");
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
    const item = buildEventListSchema([event], "Test").itemListElement[0].item;
    expect(item["@type"]).toBe("MusicEvent");
  });

  it("keeps plain Event for everything else", () => {
    const event = makeEvent({ category: ["arts"] });
    const item = buildEventListSchema([event], "Test").itemListElement[0].item;
    expect(item["@type"]).toBe("Event");
  });

  // The two must stay in lockstep: a PerformingGroup performer on a plain
  // Event is the inconsistency a separate switch would eventually produce.
  it("emits MusicEvent exactly when it emits a performer", () => {
    for (const category of [["music"], ["arts"], ["music", "family"], []]) {
      const item = buildEventListSchema([makeEvent({ category })], "T").itemListElement[0].item;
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

    expect(buildEventListSchema([event], "Test").itemListElement[0].item).toMatchSnapshot();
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

    expect(buildEventListSchema([event], "Test").itemListElement[0].item).toMatchSnapshot();
  });
});

// The spec (docs/superpowers/specs/2026-05-06-chinese-i18n-design.md §7.4)
// translates page-level names per locale; event content stays English. Until
// 2026-12-02 every /zh page emitted English breadcrumbs pointing at English
// URLs, an English CollectionPage marked en-SG, and an FAQPage marked en-SG
// over Chinese questions.
describe("JSON-LD on /zh pages", () => {
  it("builds a breadcrumb trail of Chinese names and /zh URLs", () => {
    const schema = buildBreadcrumbSchema("weekend", "family", {
      locale: "zh",
      home: "首页",
      dateLabel: "本周末",
      categoryLabel: "亲子",
    });
    const items = schema.itemListElement as { name: string; item: string }[];
    expect(items.map((i) => i.name)).toEqual(["首页", "本周末", "亲子"]);
    expect(items.map((i) => i.item)).toEqual([
      "https://sgtoday.sg/zh",
      "https://sgtoday.sg/zh/events/weekend",
      "https://sgtoday.sg/zh/events/weekend/family",
    ]);
  });

  it("marks the FAQ page with its own language and URL", () => {
    const schema = extractJsonLd(
      FAQPageJsonLd({ items: [{ id: "q1", question: "问？", plainAnswer: "答。" }], locale: "zh" }),
    );
    expect(schema.inLanguage).toBe("zh-Hans-SG");
    expect(schema["@id"]).toBe("https://sgtoday.sg/zh/faq#faq");
    const q = (schema.mainEntity as { "@id": string }[])[0];
    expect(q["@id"]).toBe("https://sgtoday.sg/zh/faq#q1");
  });

  it("keeps the English FAQ schema as it was", () => {
    const schema = extractJsonLd(
      FAQPageJsonLd({ items: [{ id: "q1", question: "Q?", plainAnswer: "A." }] }),
    );
    expect(schema.inLanguage).toBe("en-SG");
    expect(schema["@id"]).toBe("https://sgtoday.sg/faq#faq");
  });

  it("gives the WebSite node the locale's description", () => {
    const schema = extractJsonLd(
      WebsiteJsonLd({ locale: "zh", description: "发现新加坡各地今天的活动" }),
    );
    expect(schema.description).toBe("发现新加坡各地今天的活动");
    expect(schema.inLanguage).toBe("zh-Hans-SG");
  });

  it("marks a CollectionPage with the page's language", () => {
    const schema = extractJsonLd(
      CollectionPageJsonLd({
        url: "https://sgtoday.sg/zh/concerts",
        name: "新加坡演唱会与现场音乐",
        description: "说明",
        itemCount: 3,
        locale: "zh",
      }),
    );
    expect(schema.inLanguage).toBe("zh-Hans-SG");
  });
});
