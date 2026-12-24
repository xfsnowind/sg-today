/**
 * Which stored sessions of an event go with the time that the operator confirms for it.
 *
 * The site lists a recurring event by its sessions (`event_occurrences`); its own time
 * only fills in a clock that a session lacks. The stored sessions come from the reading
 * that the operator may just have corrected, and no later scrape replaces them unless it
 * reads the confirmed time (#401), so what contradicts that time is removed here.
 */
import { isSGTMidnight, sgtDayOf, sgtParts } from "@sg-today/types";

interface Session {
  /** An SGT day. */
  date: string;
  /** `HH:MM:SS`, or null when the source gives no clock. */
  start_time: string | null;
}

const dayOf = (iso: string) => sgtDayOf(new Date(iso));

/**
 * `keep`: whether any session goes with the time from `start` to `end`: they lie within
 * its days, and one of them starts at `start`. `outside`: the PostgREST filter for the
 * sessions to remove when some are kept, or null when all of them are. A `start` or
 * `end` of null was not confirmed, so it rules nothing out.
 */
export function fitSessions(
  sessions: readonly Session[],
  start: string | null,
  end: string | null,
): { keep: boolean; outside: string | null } {
  const first = start && dayOf(start);
  const last = end && dayOf(end);
  const within = sessions.filter((s) => (!first || s.date >= first) && (!last || s.date <= last));
  const keep = start
    ? within.some((s) => s.date === first && startsAt(s, start))
    : within.length > 0;
  if (!keep || within.length === sessions.length) return { keep, outside: null };
  const outside = [first && `date.lt.${first}`, last && `date.gt.${last}`].filter(Boolean);
  return { keep, outside: outside.join(",") };
}

/** A session without a clock takes the event's, and an event at midnight has none to compare. */
function startsAt({ start_time }: Session, start: string): boolean {
  if (!start_time || isSGTMidnight(start)) return true;
  const { hour, minute } = sgtParts(new Date(start).getTime());
  const [h, m] = start_time.split(":").map(Number);
  return h === hour && m === minute;
}
