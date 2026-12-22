import type { ScraperEvent } from "@sg-today/types";

/**
 * A `ScraperEvent` as a scraper hands it to `upsertEvents`: the required fields
 * and nothing else, so an optional field is absent unless the test sets it.
 */
export function makeScraperEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Test Event",
    start_time: "2026-04-13T12:00:00.000Z",
    category: [],
    is_free: false,
    source: "sistic",
    source_id: "ev-001",
    ...overrides,
  };
}
