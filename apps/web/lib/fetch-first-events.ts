import {
  getDateRange,
  getEvents,
  type EventFilters,
  type ViewPart,
} from "@sg-today/supabase-client";
import { isEventOver, type DateFilter, type Event } from "@sg-today/types";
import { byStartAsc } from "@/lib/concert-rail-rank";

/**
 * Reads of `starting` for one list. An event without an end time is over three
 * hours after its start, which the database cannot filter on, so a window that
 * began long ago has hundreds of them in front of what is still to come. Four
 * reads of 51 are 204 rows. The week of 2026 with the most of them has 176.
 */
const MAX_STARTING_READS = 4;

/**
 * The order of a list that is cut: first what starts in the window, then what
 * runs already, the one that ends first in front, last what is over. By start time
 * alone, the events that run for months hid all of today's (#753, #760, #772).
 */
function inListOrder({ starting, running, over }: Record<ViewPart, Event[]>): Event[] {
  const endMs = (e: Event) => new Date(e.end_time ?? e.start_time).getTime();
  return [
    ...starting.sort(byStartAsc),
    ...running.sort((a, b) => endMs(a) - endMs(b)),
    ...over.sort(byStartAsc),
  ];
}

/** The events of a date view that a page has read already, in the order of {@link fetchFirstEvents}. */
export function firstEventsFirst(events: Event[], date: DateFilter): Event[] {
  const now = new Date();
  const windowStart = new Date(getDateRange(date, now).start).getTime();
  const rows: Record<ViewPart, Event[]> = { starting: [], running: [], over: [] };
  for (const e of events) {
    const runs = new Date(e.start_time).getTime() < windowStart;
    rows[isEventOver(e, now.getTime()) ? "over" : runs ? "running" : "starting"].push(e);
  }
  return inListOrder(rows);
}

/**
 * The events of a date view that a list of `limit` has room for, in the order of
 * `inListOrder`.
 *
 * `events` can be longer than `limit`: it has every session of the window.
 * `truncated` says that the window holds more than the list. When that is
 * because {@link MAX_STARTING_READS} ran out, the list ends where the reading did.
 *
 * `sessions` are those of the window, from a caller that has read them.
 */
export async function fetchFirstEvents(
  supabase: Parameters<typeof getEvents>[0],
  view: Pick<EventFilters, "date" | "category" | "from" | "to">,
  limit: number,
  sessions?: readonly Event[],
): Promise<{
  /** In the order they are listed. */
  events: Event[];
  /** Those of `events` that started before the window. */
  running?: ReadonlySet<Event>;
  truncated: boolean;
}> {
  const nowMs = Date.now();
  const wanted = limit + 1; // the last one only tells that there are more
  const rows: Record<ViewPart, Event[]> = { starting: [], running: [], over: [] };
  // One-off events that are in the list with their sessions.
  const inSessions = new Set<string>();
  /** Lists the events that are not in the list yet, and says how many those were. */
  const add = (part: ViewPart, events: readonly Event[]) => {
    let added = 0;
    for (const e of events) {
      if (!e._occurrence_date && inSessions.has(e.id)) continue;
      if (e._occurrence_date && !e.is_recurring) inSessions.add(e.id);
      rows[isEventOver(e, nowMs) ? "over" : part].push(e);
      added++;
    }
    return added;
  };
  const withSessions = !sessions;
  const readPart = async (part: ViewPart, size: number, offset = 0) => {
    const page = await getEvents(supabase, { ...view, part, offset, limit: size, withSessions });
    return { ...page, added: add(part, page.data) };
  };
  if (sessions) add("starting", sessions);

  // The first read brings every session of the window, but only the earliest
  // one-off events. So a row counts once the one-off events are read up to its start.
  let unread = true;
  let last: Event | undefined; // the latest one-off event so far
  let inOrder: Event[] = [];
  for (let reads = 0, offset = 0; unread && reads < MAX_STARTING_READS; reads++) {
    const page = await readPart("starting", wanted, offset);
    last = page.data.filter((e) => !e._occurrence_date).at(-1) ?? last;
    inOrder = rows.starting.filter((e) => last && byStartAsc(e, last) <= 0);
    unread = page.hasMore && inOrder.length < wanted;
    offset = page.nextOffset;
  }
  // The list ends where the reading did. A later row would hide the gap before it.
  if (unread) return { events: inOrder.sort(byStartAsc), truncated: true };
  // One read can add fewer rows than it asked for: `getEvents` drops a party that
  // ended at the window's first midnight, and `readPart` an event listed already.
  for (const part of ["running", "over"] as const) {
    let room = wanted - rows.starting.length - rows.running.length;
    for (let offset = 0, more = true; more && room > 0; ) {
      const page = await readPart(part, room + inSessions.size, offset);
      room -= page.added;
      more = page.hasMore;
      offset = page.nextOffset;
    }
  }

  const events = inListOrder(rows);
  return { events, running: new Set(rows.running), truncated: events.length > limit };
}
