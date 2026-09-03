import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { HEADLINER_SOURCE, rankConcertList } from "@/lib/concert-rail-rank";

/**
 * Server-side concerts for the home rail (#60).
 *
 * Shared by the three pages that render `<HomeClient>` so the rail's first
 * paint cannot differ between them.
 *
 * Two reads, not one, for the same reason `/concerts` needs two: every Sports
 * Hub show has a null `on_sale_at`, so a bounded read ordered by release time
 * sorts all of them to the tail of ~250 rows and returns NONE — the rail's
 * headliner quota then has nothing to place. The source-scoped read guarantees
 * they are present.
 *
 * Deliberately small: this payload ships inside the HTML of every home-page
 * visit, and the client refetches the full set on mount.
 */
const MAIN_LIMIT = 16;
const HEADLINER_LIMIT = 12;

export async function fetchHomeConcerts(
  supabase: Parameters<typeof getEvents>[0],
  opts: { category?: string; mockDate?: string } = {},
): Promise<{ concerts: Event[]; count: number }> {
  const shared = {
    concertsOnly: true as const,
    category: opts.category,
    mockDate: opts.mockDate,
  };
  const [main, headliners] = await Promise.all([
    getEvents(supabase, { ...shared, orderBy: "on_sale_at", limit: MAIN_LIMIT }),
    getEvents(supabase, { ...shared, source: HEADLINER_SOURCE, limit: HEADLINER_LIMIT }),
  ]);
  const seen = new Set(main.data.map((e) => e.id));
  const merged = [...main.data, ...headliners.data.filter((e) => !seen.has(e.id))];
  // Same ranking the client applies, so hydration does not reorder the rail.
  return { concerts: rankConcertList(merged), count: main.count };
}
