import type { Event } from "@sg-today/types";
import { getConcerts } from "@sg-today/supabase-client";
import { HEADLINER_SOURCE, rankConcertList } from "@/lib/concert-rail-rank";

/**
 * Deliberately small: this payload ships inside the HTML of every home-page
 * visit, and the client refetches the full set on mount.
 */
const RAIL_LIMITS = { main: 16, headliners: 12 };

/**
 * Server-side concerts for the home rail (#60) and for `/concerts`.
 *
 * Shared by the three pages that render `<HomeClient>` so the rail's first
 * paint cannot differ between them.
 *
 * Two reads, not one: every Sports Hub show has a null `on_sale_at`, so a
 * bounded read ordered by release time sorts all of them to the tail of ~250
 * rows and returns NONE — the rail's headliner quota then has nothing to
 * place. The source-scoped read guarantees they are present.
 */
export async function fetchHomeConcerts(
  supabase: Parameters<typeof getConcerts>[0],
  {
    limits = RAIL_LIMITS,
    ...view
  }: { category?: string; mockDate?: string; limits?: typeof RAIL_LIMITS } = {},
): Promise<{ concerts: Event[]; dbMatchCount: number }> {
  const [main, headliners] = await Promise.all([
    getConcerts(supabase, { ...view, orderBy: "on_sale_at", limit: limits.main }),
    getConcerts(supabase, { ...view, source: HEADLINER_SOURCE, limit: limits.headliners }),
  ]);
  const seen = new Set(main.data.map((e) => e.id));
  const merged = [...main.data, ...headliners.data.filter((e) => !seen.has(e.id))];
  // Same ranking the client applies, so hydration does not reorder the list.
  return { concerts: rankConcertList(merged), dbMatchCount: main.dbMatchCount };
}
