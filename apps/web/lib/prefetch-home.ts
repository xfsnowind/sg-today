import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { fetchFirstEvents, firstEventsFirst } from "@/lib/fetch-first-events";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import { MAX_LISTED_EVENTS, type CategoryParam, type DateParam } from "@/lib/ssg-constants";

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
 * The build of a deploy stops instead (`stopDeployOnFailedRead`).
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
    initialCount: list.dbMatchCount,
    initialConcerts: rail.concerts,
    initialConcertCount: rail.dbMatchCount,
    initialHasMore: list.hasMore,
  };
}

/**
 * The events of that view as the JSON-LD and the hidden list name them, in the order
 * of `fetchFirstEvents`. A `list` that is cut has the 200 events that started first,
 * and the ones that run for months can take all of its places. What starts in the
 * view is then read again, without the sessions, which `list` has.
 */
export async function eventsForCrawlers(
  supabase: Parameters<typeof getEvents>[0],
  view: { date: DateParam; category?: CategoryParam },
  list: Pick<HomePrefetch, "initialEvents" | "initialHasMore">,
): Promise<Event[]> {
  if (!list.initialHasMore) return firstEventsFirst(list.initialEvents, view.date);
  const sessions = list.initialEvents.filter((e) => e._occurrence_date);
  return (await fetchFirstEvents(supabase, view, MAX_LISTED_EVENTS, sessions)).events;
}
