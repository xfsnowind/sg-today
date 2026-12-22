/**
 * Fixed event data for the tier-2 E2E cases (E2E-38, E2E-44).
 *
 * The home page refetches its events in the browser once it has hydrated, so a
 * `page.route` on the Supabase REST endpoints decides what the visitor ends up
 * seeing. The server HTML still carries live rows; wait for a fixture title
 * before asserting.
 *
 * Every `events` read gets the same rows, narrowed only by the request's
 * `category=cs.{…}` filters, PostgREST's "array contains". That is the one
 * predicate the page relies on the database for: the concert rail asks for
 * `category=cs.{music}`, and without it every fixture row would also land in
 * the rail, which then removes it from the exhibition rail. Nothing else about
 * the query shape is read, so the mock survives a rewrite of the reads.
 */
import type { Page, Route } from "@playwright/test";
import type { Event } from "@sg-today/types";
import { reply } from "./helpers/admin";

let nextId = 0;

/** A complete `events` row with a venue, active and non-recurring. */
export function fixtureEvent(
  overrides: Partial<Event> & Pick<Event, "title" | "start_time">,
): Event {
  nextId += 1;
  const id = `e2e-tier2-${nextId}`;
  return {
    id,
    description: null,
    language: "en",
    end_time: null,
    venue_id: `${id}-venue`,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "eventbrite",
    source_id: id,
    source_url: `https://example.com/events/${id}`,
    status: "active",
    created_at: "2026-01-01T00:00:00+00:00",
    updated_at: "2026-01-01T00:00:00+00:00",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: {
      id: `${id}-venue`,
      name: "E2E Hall",
      address: null,
      area: null,
      location: null,
      website: null,
    },
    ...overrides,
  };
}

/** The `category=cs.{a,b}` filters on a PostgREST URL, as value lists. */
function containsFilters(url: string): string[][] {
  return new URL(url).searchParams
    .getAll("category")
    .filter((v) => v.startsWith("cs.{") && v.endsWith("}"))
    .map((v) =>
      v
        .slice(4, -1)
        .split(",")
        .map((s) => s.replace(/^"|"$/g, "")),
    );
}

function contentRange(n: number): string {
  return n === 0 ? "*/0" : `0-${n - 1}/${n}`;
}

/** Answers every browser read of `events` with `rows` and every
 *  `event_occurrences` read with nothing. */
export async function mockEvents(page: Page, rows: Event[]): Promise<void> {
  await page.route(/\/rest\/v1\/events\?/, (route: Route) => {
    const wanted = containsFilters(route.request().url());
    const matching = rows.filter((row) =>
      wanted.every((values) => values.every((v) => row.category.includes(v))),
    );
    return reply(route, matching, { "content-range": contentRange(matching.length) });
  });
  await page.route(/\/rest\/v1\/event_occurrences\?/, (route: Route) =>
    reply(route, [], { "content-range": contentRange(0) }),
  );
}
