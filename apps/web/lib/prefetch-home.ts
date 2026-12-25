import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { excludeFromExhibitionRail, selectConcertRail } from "@/lib/concert-rail-rank";
import { countRenderedEvents } from "@/lib/events/classify";
import { cardSections, NOTHING_LEFT_OUT, orderCards, type LeftOut } from "@/lib/events/sections";
import { rankExhibitions } from "@/lib/exhibition-rail-rank";
import { firstEventsFirst } from "@/lib/fetch-first-events";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import type { CategoryParam, DateParam } from "@/lib/ssg-constants";

/** What a page that renders `<HomeClient>` reads. The `initial…` ones are props of it. */
export interface HomePrefetch {
  initialEvents: Event[];
  initialCount: number;
  initialConcerts: Event[];
  initialConcertCount: number;
  initialHasMore: boolean;
  initialLeftOut: LeftOut;
  /** The whole view in the order of its markdown page. Not a prop: the HTML would hold all of it. */
  forCrawlers: Event[];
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
  initialLeftOut: NOTHING_LEFT_OUT,
  forCrawlers: [],
};

/** One-off events in the first list. The HTML of the page holds all of them. */
const MAX_ONE_OFFS = 200;

/**
 * The first list of a view: its sessions, and the 200 one-off events that stand nearest
 * the top of their section, the exhibition rail included. So the first cards of every
 * section stay where they are when the browser has read the view itself. When the events
 * that start first got the places, a Saturday had none left for its afternoon (#855).
 *
 * It reads the whole view, because a card with a picture stands in front of one without,
 * and the database cannot sort by that.
 */
async function readFirstList(
  supabase: Parameters<typeof getEvents>[0],
  view: { date: DateParam; category?: CategoryParam },
) {
  const { data, dbMatchCount } = await getEvents(supabase, { ...view, fetchAll: true });
  const now = new Date();
  const sections = [
    ...cardSections(orderCards(data, view.date, { now }), view.date, { now }).map((s) => s.events),
    rankExhibitions(data, now),
  ];
  const oneOffs = sections
    .flatMap((events) => events.map((event, place) => ({ event, place })))
    .filter(({ event }) => !event._occurrence_date)
    .sort((a, b) => a.place - b.place);
  const listed = new Set(oneOffs.slice(0, MAX_ONE_OFFS).map(({ event }) => event.id));
  const isListed = (e: Event) => Boolean(e._occurrence_date) || listed.has(e.id);
  return {
    now,
    events: data.filter(isListed),
    leftOut: data.filter((e) => !isListed(e)),
    count: dbMatchCount,
    hasMore: oneOffs.length > MAX_ONE_OFFS,
    whole: firstEventsFirst(data, view.date, { now }),
  };
}

/** Counted as `HomeClient` counts the events it has, so the sums are those of the whole view. */
function countLeftOut(
  { leftOut, now }: { leftOut: Event[]; now: Date },
  concerts: Event[],
  date: DateParam,
): LeftOut {
  // The exhibition rail does not repeat what the concert rail shows.
  const onConcertRail = selectConcertRail(concerts, null);
  const sections = cardSections(orderCards(leftOut, date, { now }), date, { now });
  return {
    events: countRenderedEvents(leftOut),
    exhibitions: rankExhibitions(excludeFromExhibitionRail(leftOut, onConcertRail), now).length,
    sections: Object.fromEntries(sections.map(({ id, events }) => [id, events.length])),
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
    initialLeftOut: countLeftOut(list, rail.concerts, view.date),
    forCrawlers: list.whole,
  };
}
