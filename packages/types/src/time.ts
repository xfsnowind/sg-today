/**
 * Time utilities shared across web, scraper, and supabase-client packages.
 *
 * The previous `isMidnightUtc` checked `getUTCHours() === 0`, which is wrong
 * for SGT-anchored data: a Singapore source storing "no specific time" as
 * `T00:00:00.000+08:00` is UTC 16:00, so the guard never fired and
 * placeholder midnights leaked into the UI as "12:00 am".
 *
 * `isSGTMidnight` evaluates the timestamp in Asia/Singapore.
 */

/** A real calendar day as YYYY-MM-DD, as `isValidIsoDay` checked it. */
export type IsoDay = string & { readonly __brand: "IsoDay" };

/**
 * Strict YYYY-MM-DD day-string check — shape AND semantics. A shape-only
 * regex lets "2026-13-01" / "2026-02-30" through, and downstream
 * `new Date(...)` + Intl formatting throw RangeError on the resulting
 * Invalid Date (issue #45 range params). The round-trip compare also
 * rejects lenient-parser rollover ("2026-02-30" → Mar 2).
 */
export function isValidIsoDay(s: unknown): s is IsoDay {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** SGT days, both ends included. Null leaves that side open. */
export interface DayRange {
  from: IsoDay | null;
  to: IsoDay | null;
}

/**
 * The `from`/`to` pair every range filter accepts (#45). A bound that is not a
 * real day is dropped. An inverted pair is dropped WHOLE rather than swapped:
 * `from > to` describes a window that cannot contain anything, and silently
 * swapping it would answer a question nobody asked.
 *
 * A bound before the year 1000 is dropped too: no event is that old, and the
 * picker's month arithmetic loses the zeros of such a year (#555). The rule is
 * not in `isValidIsoDay`: an admin day input holds 0002, then 0020, while 2026
 * is typed into it.
 */
export function parseDayRange(from: unknown, to: unknown): DayRange {
  const f = isValidIsoDay(from) && from >= "1000" ? from : null;
  const t = isValidIsoDay(to) && to >= "1000" ? to : null;
  if (f && t && f > t) return { from: null, to: null };
  return { from: f, to: t };
}

/** The date fields of a DeepSeek answer, as `parseDateFields` read them. */
export interface DateFields {
  /** YYYY-MM-DD. */
  start_date: string | null;
  /** HH:MM in Singapore. */
  start_time: string | null;
  end_date: string | null;
  end_time: string | null;
}

export interface DateFieldOptions {
  /**
   * The times whose reader handles an hour past 24:00. sistic reads "27:00" as
   * 03:00 of the next day (`normalizeOverflowTime`), and eventbrite takes such an
   * end for no end and keeps the start (#551).
   */
  keepHoursPastMidnight?: readonly ("start_time" | "end_time")[];
  /** The reader takes `end_time` on the start day and does not look at `end_date`. */
  endsOnStartDay?: boolean;
}

/**
 * The four fields of a DeepSeek date answer, or null when one is not in the
 * format that the prompt asks for. Every reader joins them into
 * `${date}T${time}:00+08:00`, and Postgres refuses a timestamp it cannot read
 * together with every other row of the request (#285, #674). The scraper
 * (`callDeepSeekWithFailure`) and the admin routes (`askDateAnswer`) treat such
 * an answer as no answer.
 *
 * A field that is absent or "" reads as null. 24:00 is the midnight that ends
 * the day, to Postgres and to JS. A later hour ("27:00") is refused, except in
 * the times that `keepHoursPastMidnight` names, for a reader that handles it.
 * So is the year 0000, which Postgres does not have. Neither is refused where
 * no reader uses it: a time without its day, or an end without a start day.
 */
export function parseDateFields(
  extracted: Record<string, unknown>,
  { keepHoursPastMidnight = [], endsOnStartDay = false }: DateFieldOptions = {},
): DateFields | null {
  const orNull = (v: unknown) => (v === undefined || v === "" ? null : v);
  const isDay = (v: unknown) => v === null || isValidIsoDay(v);
  const isTime = (v: unknown) => v === null || (typeof v === "string" && /^\d{2}:[0-5]\d$/.test(v));

  const read = {
    start_date: orNull(extracted.start_date),
    start_time: orNull(extracted.start_time),
    end_date: orNull(extracted.end_date),
    end_time: orNull(extracted.end_time),
  };
  if (![read.start_date, read.end_date].every(isDay)) return null;
  if (![read.start_time, read.end_time].every(isTime)) return null;

  const fields = read as DateFields;
  const isInstant = (day: string | null, field: "start_time" | "end_time") =>
    day === null ||
    (day >= "0001" &&
      ((fields[field] ?? "00:00") <= "24:00" || keepHoursPastMidnight.includes(field)));
  const ok =
    fields.start_date === null ||
    (isInstant(fields.start_date, "start_time") &&
      isInstant(endsOnStartDay ? fields.start_date : fields.end_date, "end_time"));
  return ok ? fields : null;
}

const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * An instant moved on by the SGT offset, so that its UTC fields read as the
 * clock in Singapore. SGT is UTC+8 with no DST, so plain arithmetic is exact,
 * and it needs no time zone data in a Worker.
 */
function sgtClock(epochMs: number): Date {
  return new Date(epochMs + SGT_OFFSET_MS);
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * YYYY-MM-DD of an instant in Asia/Singapore. The one canonical derivation —
 * PR #46 review F15 found three copies (the range picker's manual +8h math,
 * getCustomRange and the home rangeStartKey both via
 * toLocaleDateString("en-CA")).
 */
export function sgtDayOf(instant: Date): IsoDay {
  return sgtClock(instant.getTime()).toISOString().slice(0, 10) as IsoDay;
}

/** The SGT weekday (0 = Sunday) and time of day of an instant. */
export function sgtParts(epochMs: number) {
  const clock = sgtClock(epochMs);
  return {
    weekday: clock.getUTCDay(),
    hour: clock.getUTCHours(),
    minute: clock.getUTCMinutes(),
    second: clock.getUTCSeconds(),
  };
}

/** 00:00 of the SGT day an instant falls on. */
export function startOfSgtDay(instant: Date): Date {
  const midnight = sgtClock(instant.getTime()).setUTCHours(0, 0, 0, 0);
  return new Date(midnight - SGT_OFFSET_MS);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Tue 8 Dec`, in SGT. */
export function formatSgtDayShort(epochMs: number): string {
  const clock = sgtClock(epochMs);
  return `${WEEKDAYS[clock.getUTCDay()]} ${clock.getUTCDate()} ${MONTHS[clock.getUTCMonth()]}`;
}

/** `Tue 8 Dec 03:00`, in SGT. */
export function formatSgtShort(epochMs: number): string {
  const { hour, minute } = sgtParts(epochMs);
  return `${formatSgtDayShort(epochMs)} ${pad2(hour)}:${pad2(minute)}`;
}

/**
 * The instant of an SGT day and `HH:MM` (null = midnight), written with its
 * `+08:00` offset. Only joins the two: a caller whose day or time may be
 * malformed checks it first.
 */
export function formatSgtIso(dateYmd: string, hhmm: string | null): string {
  return `${dateYmd}T${hhmm ?? "00:00"}:00+08:00`;
}

export function isSGTMidnight(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const { hour, minute, second } = sgtParts(new Date(iso).getTime());
  return hour === 0 && minute === 0 && second === 0;
}

/**
 * Whether a show is still ahead at `nowMs`: it has not started, or it is on
 * today and its time of day is unknown (an SGT-midnight start, see
 * `isSGTMidnight`). Read as a real start, that midnight took a show off
 * /concerts for the whole of its own day (#430). The ONE rule for the concerts
 * query and for the pages that filter its rows again as their clock moves.
 */
export function isShowAhead(startTime: string, nowMs: number): boolean {
  const start = new Date(startTime);
  if (start.getTime() > nowMs) return true;
  return isSGTMidnight(startTime) && sgtDayOf(start) === sgtDayOf(new Date(nowMs));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** What `isDateOnlyEnd` and `eventEndMs` read of an event. */
export interface EventTimes {
  start_time: string;
  end_time?: string | null;
  source: string;
  /** Set on the row of one session, whose end is always a clock time. */
  _occurrence_date?: string;
}

/**
 * Whether `end_time` names the last day of the event and no time (#182): "9-10
 * Dec" is stored with 10 Dec 00:00 as its end, and the event is on all that day.
 *
 * A midnight within a day after the start is a clock time instead, the end of a
 * party from 8 pm to 12 am. Only SISTIC stores its last day in that shape too:
 * "Wed, 30 Dec - Thu, 31 Dec" at 8 pm is two nights, and its listing has no end time.
 */
export function isDateOnlyEnd(e: EventTimes): boolean {
  if (!e.end_time || !isSGTMidnight(e.end_time)) return false;
  const lengthMs = new Date(e.end_time).getTime() - new Date(e.start_time).getTime();
  const endsTheNight = lengthMs > 0 && lengthMs < DAY_MS;
  return !endsTheNight || (e.source === "sistic" && !e._occurrence_date);
}

/** Assumed duration for an event that has a start time but no end time. */
export const DEFAULT_EVENT_DURATION_MS = 3 * 60 * 60 * 1000;

/**
 * The instant an event ends. The ONE reading of its stored times, for every
 * place that asks whether it is over or which day is its last.
 *
 * An SGT-midnight start with no end_time means "no time of day known" (see
 * `isSGTMidnight`), NOT "over three hours into that day" — so those rows never
 * end. That is what keeps exhibitions and other all-day rows out of the Ended
 * treatment.
 */
export function eventEndMs(e: EventTimes): number {
  if (e.end_time) return new Date(e.end_time).getTime() + (isDateOnlyEnd(e) ? DAY_MS : 0);
  if (isSGTMidnight(e.start_time)) return Infinity;
  return new Date(e.start_time).getTime() + DEFAULT_EVENT_DURATION_MS;
}

/** The last SGT day of an event. For a party until 12 am, and without an end, the day it starts. */
export function eventLastDay(e: EventTimes): IsoDay {
  return sgtDayOf(new Date(e.end_time ? eventEndMs(e) - 1 : e.start_time));
}

/**
 * Whether an event is already over at `nowMs`.
 *
 * The ONE definition shared by the data layer (`getEvents` deciding whether a
 * row belongs in the result set) and the display layer (`EventCard` deciding
 * whether to grey it, `compareForDisplay` whether to sink it). Two copies would
 * drift, and a card greyed by one rule while kept by another is the same class
 * of split that let the hero count and the rendered list disagree.
 */
export function isEventOver(e: EventTimes, nowMs: number): boolean {
  return eventEndMs(e) < nowMs;
}
