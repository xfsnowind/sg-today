import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { ALL_DAY_SOURCES, dedupExhibitionEvents } from "@/lib/events/classify";

/**
 * The week of events /exhibitions draws from, one row per `event.id`.
 *
 * Shared by the HTML page and its markdown twin so the two cannot list
 * different sets (#79). Both list the `isAllDayEvent` subset of it.
 */
export async function fetchExhibitionWeek(
  supabase: Parameters<typeof getEvents>[0],
): Promise<Event[]> {
  // `fetchAll` walks the whole window. A fixed 200-row page starved
  // sportshub midnight-start attractions that sorted past it (G.E.M. on
  // 23 May 2026), and a page count read from `data` stops early: `data`
  // comes back after the ended rows are dropped, and the week's first rows
  // by start_time are the ones that have ended.
  //
  // `source` keeps it to the sources an exhibition can come from. The week
  // had 977 non-recurring rows on 2026-12-20 and 860 were OnePA, Meetup, NLB,
  // Luma, NParks and Eventbrite sessions, which are never exhibitions. The
  // markdown twin reads this on every edge request.
  const { data } = await getEvents(supabase, {
    date: "week",
    fetchAll: true,
    source: ALL_DAY_SOURCES,
  });
  // Fold occurrence-expanded rows into one row per event.id. /exhibitions is
  // a campaign-level view; a Daily Mandai event or a year-long NatGallery tour
  // should render once with its true series window, not N times for each
  // occurrence in the week.
  return dedupExhibitionEvents(data);
}
