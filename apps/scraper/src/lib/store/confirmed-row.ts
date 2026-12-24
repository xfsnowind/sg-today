/**
 * What a write keeps of an event that the operator confirmed on /admin/review.
 *
 * The time of such an event is the operator's (owner, 2026-12-24): no scrape and no
 * DeepSeek answer moves it, whatever verdict comes with it (#401). Everything else about
 * the event is still the source's. The cost is that a real change of date upstream does
 * not reach the site by itself, so a reading with another time is a `ConfirmedDrift` for
 * the digest.
 */
import { formatSgtIso, isEventOver, isSGTMidnight } from "@sg-today/types";
import { namedClockTimes } from "../audit/validator.js";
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
  /** The event is over, and this run read no time still ahead: there is nothing to correct. */
  over: boolean;
}

interface Times {
  start_time: string;
  end_time?: string | null;
}

type Scraped = Times & Pick<EventInsert, "raw_date_text">;

/** What a scraped event says of its time. A day without a clock is SGT midnight. */
interface Reading extends Times {
  /** The source names no end: this one is the day of the last session. */
  endsWithSessions?: boolean;
}

/**
 * `kept`: the columns of `row` that take the stored value. `keepsSessions`: the stored
 * sessions stay too. They, and the columns that go with them, follow only the sessions
 * of a reading that agrees with the confirmed time: any other would contradict it.
 */
export function keepConfirmed(
  row: EventInsert,
  sessions: OccurrenceInsert[],
  stored: StoredSchedule,
  nowMs: number,
): { kept: Partial<EventInsert>; keepsSessions: boolean; drift: ConfirmedDrift | null } {
  const read = row.review_status === "needs_review" ? null : readTimes(row, sessions, stored);
  const agreed = read !== null && saysTheSame(read, stored);
  const keepsSessions = !agreed || sessions.length === 0;
  const confirmed: Partial<EventInsert> = {
    start_time: stored.start_time,
    end_time: stored.end_time,
    review_status: "confirmed",
    ...(!agreed && { raw_date_text: stored.raw_date_text }),
    ...(keepsSessions && {
      is_recurring: stored.is_recurring,
      recurrence_pattern: stored.recurrence_pattern,
      schedule_pattern: stored.schedule_pattern as SchedulePattern | null,
    }),
  };
  // A column that the row does not name is left alone by the write itself (#186).
  const kept = Object.fromEntries(Object.entries(confirmed).filter(([column]) => column in row));

  const newText = row.raw_date_text !== stored.raw_date_text && row.raw_date_text;
  if (agreed || (!read && !newText)) return { kept, keepsSessions, drift: null };
  const said = read ? describe(read) : "no date";
  const drift: ConfirmedDrift = {
    source_id: row.source_id,
    title: oneLine(row.title),
    confirmed: describe(stored),
    read: newText ? `${said} (${oneLine(newText)})` : said,
    textChanged: Boolean(newText),
    over: [stored, read].every((times) => !times || isOver(times, row.source, nowMs)),
  };
  return { kept, keepsSessions, drift };
}

/** Whether a scraped event and its sessions say the confirmed time. */
export function agreesWithConfirmed(
  event: Scraped,
  sessions: OccurrenceInsert[],
  confirmed: Times,
): boolean {
  return saysTheSame(readTimes(event, sessions, confirmed), confirmed);
}

/**
 * The start and end that a reading states, with the sessions for what the event itself
 * leaves open: the clock of a start that is only a day (of the shows on that day the one
 * at the confirmed time, or else the first), and the day of the last session past the
 * start when there is no end.
 */
function readTimes(event: Scraped, sessions: OccurrenceInsert[], confirmed: Times): Reading {
  const start = startsAtEight(event.raw_date_text) ? event.start_time : asDay(event.start_time);
  const day = sgtDate(start);
  const clocks = isSGTMidnight(start)
    ? sessions
        .flatMap((s) => (s.date === day && s.start_time ? [s.start_time.slice(0, 5)] : []))
        .sort()
    : [];
  const shows = clocks.map((clock) => formatSgtIso(day, clock));
  const start_time =
    shows.find((show) => sameTime(show, confirmed.start_time)) ?? shows[0] ?? start;
  if (event.end_time) return { start_time, end_time: asDay(event.end_time) };
  const lastDay = sessions.reduce((last, { date }) => (date > last ? date : last), day);
  if (lastDay === day) return { start_time };
  return { start_time, end_time: formatSgtIso(lastDay, null), endsWithSessions: true };
}

/**
 * Whether a reading says the confirmed time, as far as it goes: a day without a clock
 * says only the day, and no end says nothing about the end but that no session is past it.
 */
function saysTheSame(read: Reading, confirmed: Times): boolean {
  if (!sameTime(read.start_time, confirmed.start_time)) return false;
  if (!read.end_time) return true;
  if (read.endsWithSessions) {
    return !confirmed.end_time || sgtDate(read.end_time) <= sgtDate(confirmed.end_time);
  }
  // One day as start and end says nothing that a confirmed start without an end does not.
  return sameTime(read.end_time, confirmed.end_time ?? confirmed.start_time);
}

/** To the minute, as the operator's form has no seconds. */
function sameTime(read: string, confirmed: string): boolean {
  if (isSGTMidnight(read)) return sgtDate(read) === sgtDate(confirmed);
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  return minute(read) === minute(confirmed);
}

/** Several parsers (sistic, gbtb, visitsg, nparks) write a day without a clock as UTC midnight. */
const asDay = (iso: string): string =>
  iso.endsWith("T00:00:00.000Z") ? formatSgtIso(sgtDate(iso), null) : iso;

/**
 * UTC midnight is 08:00 in Singapore, so a start there can also be a clock: the date text
 * says 8am, or is the instant that the source's own data gives.
 */
const startsAtEight = (text: string | null | undefined): boolean =>
  namedClockTimes(text ?? null).has("08:00") || /T00:00/.test(text ?? "");

/** A start that is only a day, without an end, is over when that day is. */
function isOver(times: Reading, source: string, nowMs: number): boolean {
  const { start_time, end_time, endsWithSessions } = times;
  // That end is a day, also within 24 hours of the start, where a midnight is a party's end.
  if (end_time && endsWithSessions) {
    return Date.parse(formatSgtIso(sgtDate(end_time), "24:00")) < nowMs;
  }
  const end = end_time ?? (isSGTMidnight(start_time) ? start_time : null);
  return isEventOver({ start_time, end_time: end, source }, nowMs);
}

/** `2026-12-26 19:30 to 2026-12-26 22:00`. A day without a clock is only the day. */
const describe = ({ start_time, end_time }: Times): string =>
  end_time ? `${inSgt(start_time)} to ${inSgt(end_time)}` : inSgt(start_time);

const inSgt = (iso: string): string =>
  isSGTMidnight(iso) ? sgtDate(iso) : fromISO(iso).setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
