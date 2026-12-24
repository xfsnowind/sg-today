/**
 * What a write keeps of an event that the operator confirmed on /admin/review.
 *
 * The time of such an event is the operator's (owner, 2026-12-24): no scrape and no
 * DeepSeek answer moves it, whatever verdict comes with it (#401). Everything else about
 * the event is still the source's. The cost is that a real change of date upstream does
 * not reach the site by itself, so a reading with another time is a `ConfirmedDrift` for
 * the digest.
 */
import { fromISO, SGT, sgtDate } from "../dates/sgt-time.js";
import { oneLine } from "./well-formed-text.js";
import type { EventInsert, OccurrenceInsert, SchedulePattern } from "@sg-today/types";

/** The columns of a stored row that say when the event is. */
export interface StoredSchedule {
  start_time: string;
  end_time: string | null;
  /** On a confirmed row: the last date text that gave the confirmed time, or was confirmed with it. */
  raw_date_text: string | null;
  is_recurring: boolean;
  recurrence_pattern: string | null;
  /** Json, so the database client gives it no type. */
  schedule_pattern: unknown;
}

/** A confirmed event for which this run read another time, or a new date text it cannot read. */
export interface ConfirmedDrift {
  source_id: string;
  title: string;
  /** Both in SGT, for the operator to read. */
  confirmed: string;
  read: string;
  /**
   * The source gives another date text than the stored one, so the date may have moved.
   * Not set, the operator most likely corrected how we read this same text.
   */
  textChanged: boolean;
}

/**
 * `kept`: the columns of `row` that take the stored value. `keepsSessions`: the stored
 * sessions stay too. They, and the columns that go with them, follow only a reading that
 * agrees with the confirmed time: those of another reading would contradict it.
 */
export function keepConfirmed(
  row: EventInsert,
  sessions: OccurrenceInsert[],
  stored: StoredSchedule,
): { kept: Partial<EventInsert>; keepsSessions: boolean; drift: ConfirmedDrift | null } {
  const unread = row.review_status === "needs_review";
  const keepsSessions = unread || !agrees(row, sessions, stored);
  const confirmed: Partial<EventInsert> = {
    start_time: stored.start_time,
    end_time: stored.end_time,
    review_status: "confirmed",
    ...(keepsSessions && {
      raw_date_text: stored.raw_date_text,
      is_recurring: stored.is_recurring,
      recurrence_pattern: stored.recurrence_pattern,
      schedule_pattern: stored.schedule_pattern as SchedulePattern | null,
    }),
  };
  // A column that the row does not name is left alone by the write itself (#186).
  const kept = Object.fromEntries(Object.entries(confirmed).filter(([column]) => column in row));

  const newText = row.raw_date_text !== stored.raw_date_text && row.raw_date_text;
  if (!keepsSessions || (unread && !newText)) return { kept, keepsSessions, drift: null };
  const read = unread ? "no date" : describeTime(row.start_time, readEnd(row, sessions));
  const drift: ConfirmedDrift = {
    source_id: row.source_id,
    title: oneLine(row.title),
    confirmed: describeTime(stored.start_time, stored.end_time),
    read: newText ? `${read} (${oneLine(newText)})` : read,
    textChanged: Boolean(newText),
  };
  return { kept, keepsSessions, drift };
}

/** To the minute, as the operator's form has no seconds. A reading without an end is not another end. */
function agrees(row: EventInsert, sessions: OccurrenceInsert[], stored: StoredSchedule): boolean {
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  if (minute(row.start_time) !== minute(stored.start_time)) return false;
  if (row.end_time) return !!stored.end_time && minute(row.end_time) === minute(stored.end_time);
  if (!stored.end_time) return true;
  const lastDay = sgtDate(stored.end_time);
  return sessions.every((session) => session.date <= lastDay);
}

/** The end of the reading, or else the day of its last session when that is a later day. */
function readEnd(row: EventInsert, sessions: OccurrenceInsert[]): string | null {
  if (row.end_time) return row.end_time;
  const lastDay = sessions
    .map((session) => session.date)
    .sort()
    .at(-1);
  return lastDay && lastDay > inSgt(row.start_time).slice(0, 10) ? lastDay : null;
}

/** `2026-12-26 19:30 to 2026-12-26 22:00`. The day of a session has no clock. */
const describeTime = (start: string, end: string | null): string =>
  end ? `${inSgt(start)} to ${end.includes("T") ? inSgt(end) : end}` : inSgt(start);

const inSgt = (iso: string): string => fromISO(iso).setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
