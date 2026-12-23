import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import type { CategoryParam, DateParam } from "@/lib/ssg-constants";

/** The first list of a page that renders `<HomeClient>`, under the names of its props. */
export interface HomePrefetch {
  initialEvents: Event[];
  initialCount: number;
  initialConcerts: Event[];
  initialConcertCount: number;
  initialHasMore: boolean;
}

/**
 * What such a page renders when its read fails. The client fetches on mount.
 * A build stops here: `scripts/check-prerender.mjs` rejects a page with an
 * empty list, so nothing else may stand in for it.
 */
export const EMPTY_PREFETCH: HomePrefetch = {
  initialEvents: [],
  initialCount: 0,
  initialConcerts: [],
  initialConcertCount: 0,
  initialHasMore: false,
};

/**
 * The list and the concert rail of a home page view, read together. The rail
 * needs its own read: the list is bounded by a date and concerts run months
 * out, so it holds none of them. The rail follows the category, so a category
 * page does not show an unrelated one.
 */
export async function prefetchHome(
  supabase: Parameters<typeof getEvents>[0],
  view: { date: DateParam; category?: CategoryParam },
): Promise<HomePrefetch> {
  const [list, rail] = await Promise.all([
    getEvents(supabase, { ...view, limit: 200 }),
    fetchHomeConcerts(supabase, { category: view.category }),
  ]);
  return {
    initialEvents: list.data,
    initialCount: list.count,
    initialConcerts: rail.concerts,
    initialConcertCount: rail.count,
    initialHasMore: list.hasMore,
  };
}
