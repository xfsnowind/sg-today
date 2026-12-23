import { isSGTMidnight, sgtDayOf, sgtParts, type Event } from "@sg-today/types";
import { DAY_MS } from "./date-window";

/** An event_occurrences row's times: an SGT day, and clock times when known. */
export interface OccurrenceTimes {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

/**
 * Extract the SGT time portion (HH:MM:SS) from an ISO timestamp. Null when the
 * timestamp is null/invalid, or midnight — i.e. no meaningful time of day.
 */
export function extractSGTTime(isoTimestamp: string | null): string | null {
  if (!isoTimestamp) return null;
  const { hour, minute, second } = sgtParts(new Date(isoTimestamp).getTime());
  if (Number.isNaN(hour) || isSGTMidnight(isoTimestamp)) return null;
  return [hour, minute, second].map((n) => String(n).padStart(2, "0")).join(":");
}

/**
 * The row of one occurrence of a recurring event: the parent with full ISO
 * timestamps built from the occurrence's date + time.
 * A timeless occurrence borrows the TIME portion of the parent's timestamp so
 * events with known times (e.g. "Every Thursday 9pm") don't render "12:00 AM".
 *
 * end_time never inherits the parent's full timestamp: the parent's end_time is
 * the SERIES boundary (e.g. Dec 29 for a year-long tour), not a per-session end,
 * and carrying it onto one occurrence would defeat isEventOver and let past
 * sessions linger in upcoming-date filters.
 */
export function occurrenceRow(event: Event, occ: OccurrenceTimes): Event {
  const start = occ.start_time ?? extractSGTTime(event.start_time) ?? "00:00:00";
  const end = occ.end_time ?? extractSGTTime(event.end_time);
  const start_time = `${occ.date}T${start}+08:00`;
  return {
    ...event,
    start_time,
    end_time: endAfterStart({ start_time, end_time: end && `${occ.date}T${end}+08:00` }),
    _occurrence_date: occ.date,
    // Preserve the parent series boundaries so consumers (e.g. /exhibitions
    // dedup) can recover the campaign window after start/end are overwritten
    // above for time-bucket rendering. Purely additive.
    _parent_start_time: event.start_time,
    _parent_end_time: event.end_time ?? null,
  };
}

export const startMs = (e: { start_time: string }) => new Date(e.start_time).getTime();

/**
 * A session's end when the one on its own day is not after its start. An end clock
 * before 08:00 is a show past midnight and moves to the next day, the scraper's
 * rule (`endsPastMidnight` in occurrence-generator.ts). Any other is no end
 * time: 08:00 SGT is UTC midnight, which sources stamp on a date-only end.
 */
function endAfterStart(e: Pick<Event, "start_time" | "end_time">): string | null {
  if (!e.end_time) return null;
  const endMs = new Date(e.end_time).getTime();
  if (endMs > startMs(e)) return e.end_time;
  const [day, clock] = e.end_time.split("T");
  if (endMs === startMs(e) || clock >= "08:00") return null;
  return `${sgtDayOf(new Date(new Date(`${day}T00:00:00+08:00`).getTime() + DAY_MS))}T${clock}`;
}
