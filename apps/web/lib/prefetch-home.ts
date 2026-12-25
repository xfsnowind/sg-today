import type { Event } from "@sg-today/types";
import { getEvents, type ViewPart } from "@sg-today/supabase-client";
import { byStartAsc } from "@/lib/concert-rail-rank";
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
 * The build of a deploy stops instead (`stopDeployOnFailedRead`).
 */
export const EMPTY_PREFETCH: HomePrefetch = {
  initialEvents: [],
  initialCount: 0,
  initialConcerts: [],
  initialConcertCount: 0,
  initialHasMore: false,
};

/** One-off events in the first list. The HTML of the page holds all of them. */
const MAX_ONE_OFFS = 200;

/**
 * The first list of a view: its rows in the order of `getEvents`, without the one-off
 * events that have no place. What starts in the view and what runs already are each sure
 * of half the places. When one of them took all, cards or the exhibition rail were
 * missing until the browser had read the whole view, and the page jumped (#810).
 */
async function readFirstList(
  supabase: Parameters<typeof getEvents>[0],
  view: { date: DateParam; category?: CategoryParam },
) {
  const read = (part: ViewPart, limit: number) => getEvents(supabase, { ...view, part, limit });

  const starting = await read("starting", MAX_ONE_OFFS);
  const oneOffs = starting.data.filter((e) => !e._occurrence_date);
  const running = await read("running", Math.max(MAX_ONE_OFFS / 2, MAX_ONE_OFFS - oneOffs.length));
  const listed = [...oneOffs.slice(0, MAX_ONE_OFFS - running.data.length), ...running.data];
  const pages = [starting, running];
  if (listed.length < MAX_ONE_OFFS) {
    const over = await read("over", MAX_ONE_OFFS - listed.length);
    listed.push(...over.data);
    pages.push(over);
  }
  listed.sort((a, b) => byStartAsc(a, b) || (a.id < b.id ? -1 : 1));

  // As in `getEvents`, an event in both reads is listed once, as the one-off.
  const ids = new Set(listed.map((e) => e.id));
  const sessions = starting.data.filter((e) => e._occurrence_date && !ids.has(e.id));
  return {
    events: [...listed, ...sessions],
    count: pages.reduce((sum, page) => sum + page.dbMatchCount, 0),
    hasMore:
      pages.some((page) => page.hasMore) || oneOffs.length + running.data.length > MAX_ONE_OFFS,
  };
}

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
    readFirstList(supabase, view),
    fetchHomeConcerts(supabase, { category: view.category }),
  ]);
  return {
    initialEvents: list.events,
    initialCount: list.count,
    initialConcerts: rail.concerts,
    initialConcertCount: rail.dbMatchCount,
    initialHasMore: list.hasMore,
  };
}
