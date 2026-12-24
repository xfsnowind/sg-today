import { fromISO } from "../dates/sgt-time.js";

/** An event this many days past its end is over for good: see `ended-rows.ts` for what that skips. */
export const ENDED_GRACE_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * The test `loadEndedRowIds` runs in SQL, for an event already in memory: it
 * ended (end_time, or start_time when there is no end) more than
 * ENDED_GRACE_DAYS before `nowMs`. Strict, like the query's `lt`.
 *
 * An unreadable or missing time is NOT ended. Callers use this to skip work,
 * so "don't know" has to mean "do what you did before".
 */
export function hasEndedPastGrace(
  ev: { start_time?: string | null; end_time?: string | null },
  nowMs: number = Date.now(),
): boolean {
  const last = ev.end_time ?? ev.start_time;
  if (!last) return false;
  const dt = fromISO(last);
  if (!dt.isValid) return false;
  return dt.toMillis() < nowMs - ENDED_GRACE_DAYS * DAY_MS;
}
