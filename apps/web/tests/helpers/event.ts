import type { Event } from "@sg-today/types";

/** A complete `Event` as the web reads it. Pass only the fields the test is about. */
export function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Test Event",
    description: null,
    language: "en",
    start_time: "2026-04-01T12:00:00Z",
    end_time: "2026-04-01T15:00:00Z",
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "sistic",
    source_id: "1",
    source_url: "https://example.com/event",
    status: "active",
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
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

/** An arts event from a source with no display name, with no end time and no source URL. */
export function makeBareEvent(overrides: Partial<Event> = {}): Event {
  return makeEvent({
    id: "test-1",
    description: "A test event",
    start_time: "2026-04-13T10:00:00Z",
    end_time: null,
    category: ["arts"],
    source: "test",
    source_id: "test-1",
    source_url: null,
    created_at: "2026-04-12T00:00:00Z",
    updated_at: "2026-04-12T00:00:00Z",
    ...overrides,
  });
}
