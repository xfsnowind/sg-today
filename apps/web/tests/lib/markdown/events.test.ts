import { describe, it, expect } from "vitest";
import { renderEventsMarkdown } from "@/lib/markdown/events";
import type { Event, Venue } from "@sg-today/types";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "v1",
    name: "Esplanade",
    address: "1 Esplanade Drive",
    area: "Marina Bay",
    location: null,
    website: null,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "e1",
    title: "Test Concert",
    description: "An evening of jazz at the bay.",
    language: "en",
    start_time: "2026-04-25T11:00:00.000Z",
    end_time: "2026-04-25T14:00:00.000Z",
    venue_id: "v1",
    category: ["music"],
    price_min: 25,
    price_max: 50,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: "https://example.com/tickets",
    image_url: null,
    source: "sistic",
    source_id: "abc",
    source_url: "https://sistic.example/abc",
    status: "active",
    created_at: "2026-04-01T00:00:00.000Z",
    updated_at: "2026-04-01T00:00:00.000Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: makeVenue(),
    ...overrides,
  };
}

describe("renderEventsMarkdown", () => {
  it("renders an H1, lead paragraph, and one card per event", () => {
    const events = [
      makeEvent({ id: "a", title: "Concert A" }),
      makeEvent({ id: "b", title: "Concert B" }),
    ];
    const md = renderEventsMarkdown({
      heading: "Things to Do in Singapore Today",
      lead: "Refreshed every 6 hours.",
      events,
    });
    expect(md.split("\n")[0]).toBe("# Things to Do in Singapore Today");
    expect(md).toContain("Refreshed every 6 hours.");
    expect(md).toContain("### Concert A");
    expect(md).toContain("### Concert B");
  });

  it("includes a result-count line", () => {
    const events = [makeEvent({ id: "a" })];
    const md = renderEventsMarkdown({ heading: "Today", events });
    expect(md).toMatch(/1 event/i);
  });

  it("uses plural 'events' for multiple results", () => {
    const md = renderEventsMarkdown({
      heading: "Today",
      events: [makeEvent({ id: "a" }), makeEvent({ id: "b" })],
    });
    expect(md).toMatch(/2 events/i);
  });

  it("renders an empty-state line when no events match", () => {
    const md = renderEventsMarkdown({
      heading: "Today",
      lead: "Try a different filter.",
      events: [],
    });
    expect(md).toMatch(/no events/i);
    // Title and lead still rendered
    expect(md).toContain("# Today");
    expect(md).toContain("Try a different filter.");
  });

  it("respects a result limit and notes truncation", () => {
    const many = Array.from({ length: 60 }, (_, i) => makeEvent({ id: `e${i}`, title: `E${i}` }));
    const md = renderEventsMarkdown({ heading: "Today", events: many, limit: 30 });
    expect(md).toContain("### E0");
    expect(md).toContain("### E29");
    expect(md).not.toContain("### E30");
    expect(md).toMatch(/showing 30 of 60/i);
  });

  it("groups events by SGT day when groupByDay is true", () => {
    const events = [
      makeEvent({ id: "a", title: "Day 1 Show", start_time: "2026-04-24T11:00:00.000Z" }),
      makeEvent({ id: "b", title: "Day 2 Show", start_time: "2026-04-25T11:00:00.000Z" }),
    ];
    const md = renderEventsMarkdown({
      heading: "This week",
      events,
      groupByDay: true,
    });
    // Day headers
    expect(md).toMatch(/^## .*24 Apr/m);
    expect(md).toMatch(/^## .*25 Apr/m);
    // Day 1 Show appears before Day 2 Show
    expect(md.indexOf("Day 1 Show")).toBeLessThan(md.indexOf("Day 2 Show"));
  });

  it("starts a day heading at SGT midnight, 16:00 UTC", () => {
    const md = renderEventsMarkdown({
      heading: "This week",
      events: [
        makeEvent({ id: "a", title: "Last Minute", start_time: "2026-04-24T15:59:59.000Z" }),
        makeEvent({ id: "b", title: "First Minute", start_time: "2026-04-24T16:00:00.000Z" }),
      ],
      groupByDay: true,
    });
    const lines = md.split("\n").filter((l) => /^##/.test(l));
    expect(lines).toEqual([
      "## Friday 24 Apr",
      expect.stringContaining("Last Minute"),
      "## Saturday 25 Apr",
      expect.stringContaining("First Minute"),
    ]);
  });

  it("includes a 'View on the web' link when canonicalPath is provided", () => {
    const md = renderEventsMarkdown({
      heading: "Today",
      events: [makeEvent({ id: "a" })],
      canonicalPath: "/events/today",
    });
    expect(md).toContain("https://sgtoday.sg/events/today");
  });
});
