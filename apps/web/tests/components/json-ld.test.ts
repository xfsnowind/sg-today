import { describe, it, expect } from "vitest";
import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Event } from "@sg-today/types";
import { buildEventSchema, buildBreadcrumbSchema } from "@/lib/seo/event-schema";
import {
  CollectionPageJsonLd,
  DatasetJsonLd,
  EventListJsonLd,
  FAQPageJsonLd,
  PersonJsonLd,
  WebsiteJsonLd,
} from "@/components/json-ld";
import { makeBareEvent as makeEvent } from "../helpers/event";

/** The JSON-LD components. What they are built from is tested in lib/seo/event-schema.test.ts. */

// ---------------------------------------------------------------------------
// Helper — extract the JSON-LD payload from a rendered <script type="application/ld+json">
// produced by one of the JsonLd components above.
// ---------------------------------------------------------------------------

function extractJsonLd(node: React.ReactElement): Record<string, unknown> {
  const html = renderToStaticMarkup(node);
  // dangerouslySetInnerHTML output sits between the opening and closing tags
  const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error("No JSON-LD script tag rendered");
  // The script body as it is: JSON.parse reads the unicode escapes of < and >.
  return JSON.parse(match[1]) as Record<string, unknown>;
}

// The ItemList inside the rendered EventListJsonLd (CollectionPage.mainEntity).
type RenderedItemList = {
  "@type": string;
  name: string;
  numberOfItems: number;
  itemListElement: Array<{
    "@type": string;
    position: number;
    item: { name: string; startDate?: string };
  }>;
};
function renderedList(events: Event[], pageTitle = "Test") {
  const schema = extractJsonLd(EventListJsonLd({ events, pageTitle }));
  return { schema, list: schema.mainEntity as RenderedItemList };
}
const numbered = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    makeEvent({ id: `e-${i}`, title: `Event ${i}`, source_id: `e-${i}` }),
  );

describe("EventListJsonLd schema", () => {
  describe("basic structure", () => {
    it("has the schema.org @context and an ItemList as its main entity", () => {
      const { schema, list } = renderedList([], "Today's Events");
      expect(schema["@context"]).toBe("https://schema.org");
      expect(list["@type"]).toBe("ItemList");
    });

    it("uses the provided pageTitle as name", () => {
      const { schema, list } = renderedList([], "Weekend Events");
      expect(schema.name).toBe("Weekend Events");
      expect(list.name).toBe("Weekend Events");
    });

    it("produces empty itemListElement for no events", () => {
      const { list } = renderedList([], "Empty");
      expect(list.itemListElement).toEqual([]);
      expect(list.numberOfItems).toBe(0);
    });
  });

  describe("event slicing", () => {
    it("includes all events when there are fewer than 50", () => {
      const { list } = renderedList(numbered(5));
      expect(list.itemListElement).toHaveLength(5);
      expect(list.numberOfItems).toBe(5);
    });

    it("slices to maximum 50 events", () => {
      const { list } = renderedList(numbered(55));
      expect(list.itemListElement).toHaveLength(50);
      expect(list.numberOfItems).toBe(50);
    });

    it("preserves order when slicing (first 50, not last 50)", () => {
      const { list } = renderedList(numbered(52));
      expect(list.itemListElement[0].item.name).toBe("Event 0");
      expect(list.itemListElement[49].item.name).toBe("Event 49");
    });
  });

  // Its schedule stands for all sessions, so the item of each one is the same.
  it("lists a series with a schedule once, and any other session with its own start (#783)", () => {
    const sessions = (id: string, more: Partial<Event>) =>
      ["2026-04-13T10:00:00Z", "2026-04-20T10:00:00Z"].map((start_time) =>
        makeEvent({ id, title: id, source_id: id, start_time, ...more }),
      );
    const { list } = renderedList([
      ...sessions("tour", {
        schedule_pattern: { repeatFrequency: "P1W", byDay: ["MO"], startTime: "18:00" },
      }),
      ...sessions("concert", {}),
    ]);

    expect(
      list.itemListElement.map(({ position, item }) => [position, item.name, item.startDate]),
    ).toEqual([
      [1, "tour", undefined],
      [2, "concert", "2026-04-13T10:00:00Z"],
      [3, "concert", "2026-04-20T10:00:00Z"],
    ]);
    expect(list.itemListElement[0].item).not.toHaveProperty("endDate");
    expect(list.itemListElement[0].item).toHaveProperty("eventSchedule.byDay", ["MO"]);
    expect(list.numberOfItems).toBe(3);
  });

  describe("ListItem structure", () => {
    it("uses correct @type and 1-based position", () => {
      const { list } = renderedList([makeEvent(), makeEvent({ id: "e-2", source_id: "e-2" })]);
      expect(list.itemListElement[0]["@type"]).toBe("ListItem");
      expect(list.itemListElement[0].position).toBe(1);
      expect(list.itemListElement[1].position).toBe(2);
    });

    it("maps event title to item name", () => {
      const event = makeEvent({ title: "Jazz Night at Clarke Quay" });
      const item = buildEventSchema(event);
      expect(item.name).toBe("Jazz Night at Clarke Quay");
    });

    it("maps start_time to startDate", () => {
      const event = makeEvent({ start_time: "2026-04-15T19:00:00Z" });
      const item = buildEventSchema(event);
      expect(item.startDate).toBe("2026-04-15T19:00:00Z");
    });

    it("sets item @type to Event", () => {
      const item = buildEventSchema(makeEvent());
      expect(item["@type"]).toBe("Event");
    });
  });

  describe("end_time handling", () => {
    it("includes endDate when end_time is present", () => {
      const event = makeEvent({ end_time: "2026-04-13T18:00:00Z" });
      const item = buildEventSchema(event);
      expect(item.endDate).toBe("2026-04-13T18:00:00Z");
    });

    it("omits endDate when end_time is null", () => {
      const event = makeEvent({ end_time: null });
      const item = buildEventSchema(event);
      expect(item).not.toHaveProperty("endDate");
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
      const item = buildEventSchema(event);
      const location = item.location;
      expect(location.name).toBe("Esplanade");
      expect(location["@type"]).toBe("Place");
    });

    it("defaults to 'Singapore' when venue is null", () => {
      const event = makeEvent({ venue: null });
      const item = buildEventSchema(event);
      expect(item.location.name).toBe("Singapore");
    });

    it("defaults to 'Singapore' when venue is undefined", () => {
      const event = makeEvent();
      // Remove venue property entirely
      delete (event as unknown as Record<string, unknown>).venue;
      const item = buildEventSchema(event);
      expect(item.location.name).toBe("Singapore");
    });

    it("always includes PostalAddress with addressCountry SG", () => {
      const event = makeEvent();
      const item = buildEventSchema(event);
      const address = item.location.address;
      expect(address["@type"]).toBe("PostalAddress");
      expect(address.addressCountry).toBe("SG");
    });
  });

  describe("source_url handling", () => {
    it("includes url when source_url is present", () => {
      const event = makeEvent({ source_url: "https://example.com/event" });
      const item = buildEventSchema(event);
      expect(item.url).toBe("https://example.com/event");
    });

    it("omits url when source_url is null", () => {
      const event = makeEvent({ source_url: null });
      const item = buildEventSchema(event);
      expect(item).not.toHaveProperty("url");
    });
  });

  describe("free event handling", () => {
    it("includes isAccessibleForFree and offers when event is free", () => {
      // `is_sold_out_known` matters here: InStock is a TRUE statement for a
      // free event whose source reported availability, and the point of the
      // three-state change is that it is not asserted otherwise.
      const event = makeEvent({ is_free: true, is_sold_out_known: true });
      const item = buildEventSchema(event);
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
      const item = buildEventSchema(event);
      expect(item.offers).toEqual({ "@type": "Offer", price: 0, priceCurrency: "SGD" });
    });

    it("claims InStock only when a source actually reported availability", () => {
      const event = makeEvent({ is_free: true, is_sold_out: false, is_sold_out_known: true });
      const item = buildEventSchema(event);
      expect(item.offers).toMatchObject({ availability: "https://schema.org/InStock" });
    });

    it("reports SoldOut when a source observed it", () => {
      const event = makeEvent({ is_free: true, is_sold_out: true, is_sold_out_known: true });
      const item = buildEventSchema(event);
      expect(item.offers).toMatchObject({ availability: "https://schema.org/SoldOut" });
    });

    it("omits isAccessibleForFree and offers when event is not free", () => {
      const event = makeEvent({ is_free: false });
      const item = buildEventSchema(event);
      expect(item).not.toHaveProperty("isAccessibleForFree");
      expect(item).not.toHaveProperty("offers");
    });
  });

  describe("static schema fields", () => {
    it("includes eventStatus as EventScheduled", () => {
      const item = buildEventSchema(makeEvent());
      expect(item.eventStatus).toBe("https://schema.org/EventScheduled");
    });

    it("includes eventAttendanceMode as OfflineEventAttendanceMode", () => {
      const item = buildEventSchema(makeEvent());
      expect(item.eventAttendanceMode).toBe("https://schema.org/OfflineEventAttendanceMode");
    });

    it("includes organizer with pretty source name and url", () => {
      const event = makeEvent({ source: "eventbrite" });
      const item = buildEventSchema(event);
      const organizer = item.organizer;
      expect(organizer["@type"]).toBe("Organization");
      expect(organizer.name).toBe("Eventbrite");
      expect(organizer.url).toBe("https://www.eventbrite.sg");
    });

    it("falls back to raw slug when source is unknown", () => {
      const event = makeEvent({ source: "test" });
      const item = buildEventSchema(event);
      const organizer = item.organizer;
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
      const item = buildEventSchema(event);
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
      const item = buildEventSchema(event);
      expect(item).not.toHaveProperty("endDate");
      expect(item).not.toHaveProperty("url");
      expect(item).not.toHaveProperty("isAccessibleForFree");
      expect(item).not.toHaveProperty("offers");
      expect(item.location.name).toBe("Singapore");
    });
  });

  describe("full serialization round-trip", () => {
    it("produces valid JSON from a realistic event list", () => {
      const event = makeEvent({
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
      });
      const html = renderToStaticMarkup(
        EventListJsonLd({ events: [event], pageTitle: "Tonight's Events" }),
      );
      const body = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1];

      // Should not contain raw < or >
      expect(body).not.toContain("<");
      expect(body).not.toContain(">");

      // Should be valid JSON as the browser reads it: the script body, as is
      const parsed = JSON.parse(body);
      expect(parsed["@type"]).toBe("CollectionPage");
      expect(parsed.mainEntity.itemListElement[0].item.name).toBe("Live Music <Unplugged>");
      // Each list item is the event's own schema, which the tests above pin.
      expect(parsed.mainEntity.itemListElement[0].item).toEqual(buildEventSchema(event));
    });
  });
});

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
    expect(schema.distribution).toContainEqual({
      "@type": "DataDownload",
      encodingFormat: "application/rss+xml",
      contentUrl: "https://sgtoday.sg/feed.xml",
      name: "RSS feed of latest events",
    });
  });

  it("wraps /data-sources.txt as a flat-text distribution", () => {
    const schema = extractJsonLd(DatasetJsonLd());
    expect(schema.distribution).toContainEqual({
      "@type": "DataDownload",
      encodingFormat: "text/plain",
      contentUrl: "https://sgtoday.sg/data-sources.txt",
      name: "Source manifest (flat-text scraper inventory)",
    });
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
