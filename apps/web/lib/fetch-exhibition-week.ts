import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { dedupExhibitionEvents } from "@/lib/event-utils";

const PAGE_SIZE = 200;
// A safety valve, not a feature cap.
const MAX_PAGES = 50;

/**
 * The week of events /exhibitions draws from, one row per `event.id`.
 *
 * Shared by the HTML page and its markdown twin so the two cannot list
 * different sets (#79). Both list the `isAllDayEvent` subset of it.
 */
export async function fetchExhibitionWeek(
  supabase: Parameters<typeof getEvents>[0],
): Promise<Event[]> {
  // Walk the full week of events in pages — /exhibitions is a campaign-
  // level view and must not silently drop rows when the week's
  // non-recurring event count exceeds a fixed page size. The previous
  // `limit: 200` starved sportshub midnight-start attractions whose
  // start_time sorted past the cutoff (G.E.M. on 23 May 2026).
  //
  // `offset` here paginates the non-recurring query (q1) inside
  // `getEvents`; the recurring-occurrences query (q2) returns rows only
  // on the first page (offset 0) and runs count-only on later pages
  // (round-3 H4), so occurrences appear exactly once — no cross-page
  // duplicates to collapse. The stop condition is "this page added fewer
  // than PAGE_SIZE NEW non-recurring ids", driven purely by q1's pagination.
  const all: Event[] = [];
  const seenNonRecurringIds = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data } = await getEvents(supabase, {
      date: "week",
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE,
    });
    let newIds = 0;
    for (const e of data) {
      all.push(e);
      if (!e._occurrence_date && !seenNonRecurringIds.has(e.id)) {
        seenNonRecurringIds.add(e.id);
        newIds++;
      }
    }
    if (newIds < PAGE_SIZE) break;
  }
  // Fold occurrence-expanded rows into one row per event.id. /exhibitions is
  // a campaign-level view; a Daily Mandai event or a year-long NatGallery tour
  // should render once with its true series window, not N times for each
  // occurrence in the week.
  return dedupExhibitionEvents(all);
}
