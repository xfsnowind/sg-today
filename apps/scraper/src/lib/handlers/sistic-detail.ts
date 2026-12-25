/**
 * SISTIC's event-detail API: what its payload says of the ticket sale and the
 * schedule. The request, and the DeepSeek question about a schedule that no parser
 * reads, are in `sources/sistic.ts`.
 */
import {
  formatSgtIso,
  isSGTMidnight,
  sgtParts,
  type OccurrenceInsert,
  type ScraperEvent,
} from "@sg-today/types";
import { MONTH_MAP, parseTimeRange, parseTimeToHHMM, ymd } from "../dates/date-utils.js";
import {
  MONTH,
  nextListed,
  parseEventDateExplicit,
  parseMultiSessionNotes,
  readRange,
  type ScheduleResult,
  WEEKDAY,
  weekdaysFit,
} from "../dates/schedule-parser.js";
import {
  addDays,
  dayDiff,
  fromSGTWallClock,
  sgtDate,
  sgtInstant,
  toUtcIso,
} from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import {
  extractTimeFromISO,
  generateOccurrences,
  lastSessionDate,
  OPEN_RUN_DAYS,
  runEndDay,
  scheduleDays,
  sessionEndDay,
} from "../occurrences/occurrence-generator.js";
import {
  dailyHours,
  DATED,
  DATED_REMARK,
  isOneRun,
  parseDatedSchedule,
  parseOccurrenceText,
  readPureDates,
  readPureLines,
  shortMonths,
} from "../occurrences/occurrence-text-parser.js";
import { listedRun, listedStart, type RunBounds } from "./sistic-listing.js";
import { parseSisticRunEnd } from "./sistic.js";

interface TicketButtons {
  buttons?: { text?: string | null }[] | null;
}

export interface SisticDetailResponse extends TicketButtons {
  event_date?: string | null; // e.g. "Sun, 5 Apr 2026, 2pm" — most reliable time source
  event_date_notes?: string | null; // HTML with detailed schedule
  /**
   * When the page is taken down, SGT: at the end of the last show, or at 23:59 of a later day.
   * No time of an event.
   */
  publish_end_date_time?: string | null;
  /**
   * Ticket release moment, SGT wall-clock with NO offset
   * (`"2026-07-20T15:00:00"`). Present on 100% of upcoming concert details
   * (108/108 sampled 2026-09-02). Historical, not a forecast — SISTIC lists
   * an event only after its sale has started.
   */
  on_sale_date?: string | null;
  /** HTML tier list ("Standard: S$128, S$88<br>Wheelchair : S$38"); read by publicPriceFloor. */
  ticket_pricing?: string | null;
  /** The venue, with its country and, for a tour, a line for each stop; read by `placeOf`. */
  venue_name?: {
    name?: string | null;
    description?: string | null;
    latitude?: string | null;
    longitude?: string | null;
    /** SISTIC's own id for the country. Empty for an event without a venue. */
    country?: string | null;
  } | null;
  /** What the show is, in HTML. That of a weekly one can have a line-up with dates (#899). */
  description?: string | null;
  /** SISTIC's own genre ("Concert", "Family Entertainment"); read by social/live-music. */
  primary_genre?: string | null;
  /** 1 = sold out. A real field, unlike our own hardcoded `is_sold_out`. */
  soldout_status?: number | null;
  /** The ticket buttons. ArtScience Museum has them under the month of the tickets: "Jan 2027". */
  button_groups?: ({ title?: string | null } & TicketButtons)[] | null;
  /** Discounts (concessions, bundles); read by regularFloorOverPromotion. */
  promotions?: Array<{ title?: string | null }> | null;
}

// `fromSGTWallClock` is contracted for strings KNOWN to carry no offset
// (sgt-time.ts:22-29). Luxon's `{ zone }` is only a DEFAULT: an input that
// carries its own offset wins and `isValid` stays true — verified 2026-09-03,
// `"2026-07-20T15:00:00Z"` comes back valid and 8 HOURS OFF. A bare date is
// equally wrong (`"2026-07-20"` -> SGT midnight -> the day before, 16:00 UTC).
// So validate the shape before trusting the wrapper.
const BARE_SGT_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * Read SISTIC's `on_sale_date` as an SGT wall-clock instant (#60).
 *
 * Returns null — never a guess — on any shape we do not recognise, because a
 * silently wrong instant is worse than an absent one: users would arrive for
 * the ticket drop at the wrong moment. An unrecognised NON-EMPTY value also
 * raises a structure warning so upstream format drift reaches the digest
 * rather than only stdout (CLAUDE.md: scraper failures must never be silent).
 * An absent field is the normal case for a non-ticketed event and is NOT
 * reported.
 */
export function parseOnSaleDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!BARE_SGT_LOCAL.test(raw)) {
    recordStructureWarning({
      source: "sistic",
      selector: "on_sale_date",
      detail: "unexpected shape — expected bare SGT local datetime",
      sample: raw.slice(0, 60),
    });
    return null;
  }
  const dt = fromSGTWallClock(raw);
  // isValid MUST be checked before toUtcIso: its `!` assertion (sgt-time.ts:52)
  // is only safe on a checked DateTime.
  return dt.isValid ? toUtcIso(dt) : null;
}

/**
 * Project a SISTIC detail payload onto our ticket-state columns (#60).
 *
 * 🚨 Returns ALL THREE fields, always — never a partial object. postgrest-js
 * computes `columns=` as the union of every key in the request
 * (PostgrestQueryBuilder.ts:1080), and upsert.ts passes no `defaultToNull`, so
 * `Prefer: missing=default` is NOT sent. When the whole batch was one request,
 * a row missing a key the union contained got NULL from json_to_recordset — and
 * `is_sold_out` is `not null` (initial_schema.sql:28), so the request was
 * rejected and the ENTIRE batch lost: the 2026-08-11 failure mode. upsertEvents
 * now sends one request per key set (#186), so a partial object would split the
 * batch rather than sink it; returning all three keeps it in one request.
 *
 * `prior` carries the stored row, so an absent observation preserves what we
 * already knew instead of asserting false. Same no-clobber shape as
 * `image_url` in upsert.ts.
 */
export function mapDetailToTicketFields(
  detail: SisticDetailResponse | undefined,
  prior?: { on_sale_at?: string | null; is_sold_out?: boolean; is_sold_out_known?: boolean },
): { on_sale_at: string | null; is_sold_out: boolean; is_sold_out_known: boolean } {
  const kept = {
    on_sale_at: prior?.on_sale_at ?? null,
    is_sold_out: prior?.is_sold_out ?? false,
    is_sold_out_known: prior?.is_sold_out_known ?? false,
  };
  if (!detail) return kept; // no observation this run

  const onSaleAt = parseOnSaleDate(detail.on_sale_date);
  const observed = detail.soldout_status != null;
  return {
    // A parse failure must not erase a release time captured earlier.
    on_sale_at: onSaleAt ?? kept.on_sale_at,
    is_sold_out: observed ? detail.soldout_status === 1 : kept.is_sold_out,
    is_sold_out_known: observed || kept.is_sold_out_known,
  };
}

/**
 * Check if text contains schedule-like content (day names + times, or date patterns + times).
 * Used to determine if DeepSeek should be called for complex schedule extraction
 * when parseMultiSessionNotes couldn't handle the format.
 */
export function isScheduleText(text: string): boolean {
  if (text.length < 15) return false;
  const hasDayNames = /\b(?:mon|tue|wed|thu|fri|sat|sun)\w*\b/i.test(text);
  const hasDatePattern = /\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(
    text,
  );
  const hasTimePattern = /\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)/i.test(text);
  return (hasDayNames && hasTimePattern) || (hasDatePattern && hasTimePattern);
}

/**
 * Does the text name a calendar date at all? ("15 May", "1st Sep",
 * "October 3", "2026-05-15", "5/9/2026").
 *
 * The step-2 DeepSeek call asks for a start DATE, so text with none can only be
 * answered by guessing from the current clock. Speedboat ("Hourly from 12 pm to
 * 6 pm, Monday to Sunday", empty event_date) got "the next departure from now"
 * at confidence 95 — cached 60 days and expiring the event the next day — then a
 * low-confidence non-answer re-bought every run. Steps 3-4 already lift the time.
 */
export function hasCalendarDate(text: string): boolean {
  const mon = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)";
  // A date that only bounds the timetable ("up till 18 October 2026", "from 19
  // October 2026 onwards", "valid till 31 Dec") names no session, so the call
  // is still the clock-dependent one above. 2026-10-13: Speedboat's notes gained
  // exactly these two and the gate let it through — 6,980 tokens, truncated
  // twice, for a confidence-0 answer. A bare "from X" stays: it can be the start.
  //
  // Nor does "from X, opening hours will be …": the day an attraction's hours
  // change. 2026-12-02..04: SkyPark Observation Deck (event_date "Daily") paid
  // ~2,100 tokens a run for a date it never used, while step 4 lifted the hours.
  const date = `(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${mon}[a-z]*|${mon}[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)(?:,?\\s+\\d{4})?`;
  const sessions = text
    .replace(new RegExp(`\\b(?:up\\s+(?:till|until|to)|until|till|through)\\s+${date}`, "gi"), " ")
    .replace(new RegExp(`\\bfrom\\s+${date}\\s+onwards?\\b`, "gi"), " ")
    .replace(
      new RegExp(`\\bfrom\\s+${date},?\\s+(?:the\\s+)?(?:opening|operating)\\s+hours\\b`, "gi"),
      " ",
    );
  return (
    new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${mon}`, "i").test(sessions) ||
    new RegExp(`\\b${mon}[a-z]*\\.?\\s+\\d{1,2}\\b`, "i").test(sessions) ||
    /\b\d{4}-\d{2}-\d{2}\b/.test(sessions) ||
    /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(sessions)
  );
}

/**
 * Check if a start_time looks like it has no real time info or a suspicious
 * early-morning time (00:00–06:59 SGT).  These events need enrichment from
 * the detail API which has authoritative session times.
 *
 * Covers: midnight UTC placeholders ("T00:00:00.000Z"), midnight SGT, and
 * bad DB-rule times like 03:00 SGT.
 */
export function sisticNeedsDetailTime(startTime: string): boolean {
  // Midnight UTC placeholder — no time info at all
  if (startTime.endsWith("T00:00:00.000Z")) return true;

  // Parse and check SGT hour: 00:00–06:59 SGT is suspicious
  const d = new Date(startTime);
  if (isNaN(d.getTime())) return true;
  return sgtParts(d.getTime()).hour < 7;
}

/**
 * Normalize times with hours >= 24 (e.g. "27:00" for 3 AM next day).
 * Some SISTIC/DeepSeek responses use entertainment-industry midnight-rollover notation.
 */
export function normalizeOverflowTime(
  dateStr: string,
  timeHHMM: string,
): { date: string; time: string } {
  const [hoursStr, minutesStr] = timeHHMM.split(":");
  const hours = parseInt(hoursStr, 10);
  if (isNaN(hours) || hours < 24) return { date: dateStr, time: timeHHMM };
  const extraDays = Math.floor(hours / 24);
  const normalizedHours = hours % 24;
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + extraDays);
  const newDate = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  return {
    date: newDate,
    time: `${String(normalizedHours).padStart(2, "0")}:${minutesStr ?? "00"}`,
  };
}

/**
 * Longer than any show is prepared or stays: an attraction. The longest that a stored one-night show
 * was on sale is 436 days (comedy0727, 2026-12-23), and the oldest that the newest picture of a show
 * is on the day of the listing is 518 days (2026-12-25).
 */
const YEARS = 730;
/** The day that SISTIC lists can be beside the run. moulin0427 has it a week after its last show. */
const LONGEST_GAP_DAYS = 7;

/** The run of an event whose page knows more of it than the listing. */
export interface PageRun {
  /** Its first and its last day, written as the listing writes them. */
  bounds: RunBounds;
  /**
   * `page`: the days that the page writes. `since`: an attraction that is open every day since
   * its tickets are on sale, and that the listing puts on its last day alone. `ahead`: open every
   * day, and these are the next `OPEN_RUN_DAYS` at most, because no field has the last one.
   */
  kind: "page" | "since" | "ahead";
  /** What the page writes of its date. */
  dateText: string;
}

/** The bounds of a run as the listing writes them, from YYYY-MM-DD. */
export function boundsOf(startDate: string, endDate: string): RunBounds {
  const written = (day: string) => fromSGTWallClock(day).toFormat("d MMM yyyy");
  return { startDate: written(startDate), endDate: written(endDate) };
}

/** "Jan 2027", "Jan - Dec 2027", "Nov 2026 - Jan 2027", "January & February 2027", and no more. */
const MONTHS = new RegExp(
  String.raw`^\s*(${MONTH})(?:(?:\s+(\d{4}))?\s*(?:[-–—&]|to|and)\s*(${MONTH}))?\s+(\d{4})\s*$`,
  "i",
);

/** The first and the last day of the months that `text` is, or null when it is anything else (#863). */
function daysOfMonths(text: string): { start: string; end: string } | null {
  const [, from, fromYear, to = from, year] = MONTHS.exec(text) ?? [];
  if (!from) return null;
  const [first, last] = [from, to].map((name) => MONTH_MAP[name.slice(0, 3).toLowerCase()]);
  return readRange(
    { year: fromYear ? Number(fromYear) : null, month: first, day: 1 },
    { year: Number(year), month: last, day: 31 },
    text,
  );
}

/** A button's label that begins with a month, whatever comes after it. */
const BEGINS_WITH_MONTH = new RegExp(String.raw`^\s*(?:${MONTH})\b`, "i");

/** From the first to the last month that a ticket button of the page is for. */
function ticketMonths(
  detail: SisticDetailResponse,
  report: (verdict: string) => void,
): { start: string; end: string } | null {
  const groups = detail.button_groups ?? [];
  const buttons = [detail, ...groups].flatMap((its) => its.buttons ?? []);
  const labels = [...groups.map(({ title }) => title), ...buttons.map(({ text }) => text)];
  const texts = labels.map((label) => notesText(label ?? "").trim());
  const months = texts.flatMap((text) => daysOfMonths(text) ?? []);
  if (months.length === 0) return null;
  const unread = texts.find((text) => BEGINS_WITH_MONTH.test(text) && !daysOfMonths(text));
  if (unread) report(`Its ticket button "${unread}" is not read, so check its months`);
  const ends = months.map(({ end }) => end).sort();
  return { start: months.map(({ start }) => start).sort()[0], end: ends.at(-1)! };
}

/**
 * The run of an event when it is not that of the listing, by this table, and null when it is.
 *
 * | listing | page | run |
 * | --- | --- | --- |
 * | one day | `Daily`, on sale for more than two years before that day | since the sale began (#826) |
 * | one day | `Daily`, up for years, and its newest picture is years old | from today on (#849) |
 * | one day | `Daily`, and its ticket buttons have months | in these months, but for the one it can open in (#863) |
 * | one day | `Daily`, and no month | the listing's |
 * | one day | one run with that day in it, or at most `LONGEST_GAP_DAYS` from it | the page's (#849) |
 * | several days | one run that has a day of it and ends later | until the end of the page (#844) |
 * | several days | months alone, `Jan - Dec 2027` | its days in these months (#863) |
 * | any | a list of dates, and its notes have the shows until the last one | as one run |
 * | any | other days that are no certain run (`doubtOfRun`) | the listing's |
 * | over | `Daily` or `Ongoing` | the listing's |
 *
 * The digest names an event whose page is not followed, and one whose listed day is not in its run.
 *
 * SISTIC lists teamLab Future World on 31 Dec 2030 alone. A one-night show is listed the same way
 * ("Sat, 10 Jul - Sat, 10 Jul 2027"), so only the page tells the two apart. When the attraction
 * opened, no field says. khufu2027 was extended until April, and SISTIC still listed it until
 * November: the site had it on no day in between.
 */
export function pageRun(
  event: ScraperEvent,
  detail: SisticDetailResponse,
  bounds: RunBounds,
): PageRun | null {
  const { startDate, endDate } = listedRun(bounds);
  if (!startDate || !endDate) return null;
  const dateText = notesText(detail.event_date ?? "").trim();
  const isOneDay = startDate === endDate;
  const report = (verdict: string) =>
    recordStructureWarning({
      source: "sistic",
      selector: "run of the page",
      detail:
        `${event.source_id}: the page says "${dateText}", and the listing ` +
        `${isOneDay ? startDate : `${startDate} to ${endDate}`}. ${verdict}`,
      subject: event.source_id,
      url: event.source_url ?? undefined,
      kind: "unwritten",
    });
  if (isOneDay && /^daily$/i.test(dateText)) return dailyRun(detail, startDate, report);
  if (/^(?:daily|ongoing)$/i.test(dateText)) {
    if (endDate < sgtDate(new Date().toISOString())) report("The listing stands, and it is over");
    return null;
  }
  const months = isOneDay ? null : daysOfMonths(dateText);
  if (months) {
    const first = startDate > months.start ? startDate : months.start;
    const last = endDate < months.end ? endDate : months.end;
    if (first > last) report("The listing stands, because the two have no day in common");
    if (first > last || (first === startDate && last === endDate)) return null;
    return { kind: "page", bounds: boundsOf(first, last), dateText };
  }

  const { firstDate, lastDate } =
    parseEventDateExplicit(detail.event_date, undefined, startDate) ?? {};
  if (!firstDate || !lastDate) return null;
  const gap = Math.max(0, dayDiff(firstDate, endDate), dayDiff(startDate, lastDate));
  if (!isOneDay && gap === 0 && lastDate <= endDate) return null;
  const doubt = doubtOfRun(detail, dateText, { firstDate, lastDate }, { endDate, isOneDay, gap });
  if (doubt) {
    report(`The listing stands, because ${doubt}`);
    return null;
  }
  if (gap > 0) report("The page stands, and the event is not on the day of the listing");
  return { kind: "page", bounds: boundsOf(isOneDay ? firstDate : startDate, lastDate), dateText };
}

/**
 * The run of a page that says "Daily" and that the listing has on one day (#849).
 *
 * No field says when the doors open or close, and the day of the listing can be the last one with a
 * ticket (asmed2027) or weeks before the opening (asmmth2026). So the event is on in the months that
 * its tickets are for (#863), and without them on the day of the listing alone. The month after its
 * sale began does not count: asmmth2026 and asmed2027 each open a month after theirs, asmed2027 on 23
 * January with a button for January. A day too few is better than one on which the doors are closed.
 *
 * Nobody changes the page of an exhibition that has closed: three still said "Daily" at the end of
 * December, and their last months were April and May. An attraction that has been open for years
 * sells the next weeks alone, and stays open after them.
 */
function dailyRun(
  detail: SisticDetailResponse,
  day: string,
  report: (verdict: string) => void,
): PageRun | null {
  const saleDay = (detail.on_sale_date ?? "").slice(0, 10);
  const isYearsAfter = (later: string, earlier: string) => dayDiff(later, earlier) > YEARS;
  if (isYearsAfter(day, saleDay)) {
    return { kind: "since", bounds: boundsOf(saleDay, day), dateText: "Daily" };
  }
  const upUntil = (detail.publish_end_date_time ?? "").slice(0, 10);
  const isAttraction = isYearsAfter(upUntil, day) && isYearsAfter(day, newestPicture(detail));
  const today = sgtDate(new Date().toISOString());
  const open = isAttraction ? { start: today, end: upUntil } : ticketMonths(detail, report);
  if (!open) {
    report("The listing stands, because no ticket button has a month");
    return null;
  }
  const next = open.start > today ? open.start : today;
  if (upUntil && upUntil < next) {
    report(`The listing stands, because its page was up until ${upUntil}`);
    return null;
  }
  if (open.end < next) {
    report(`The listing stands, because its tickets were for the months until ${open.end}`);
    return null;
  }
  const openForSure = isAttraction || !saleDay ? next : firstOfMonthAfter(saleDay, 2);
  const first = openForSure > next ? openForSure : next;
  if (open.end < first || (upUntil && upUntil < first)) {
    report("The listing stands, because no field says on which day it opens");
    return null;
  }
  if (first > next) report(`No field says on which day it opens, so it is on from ${first}`);
  if (day > open.end) report("The page stands, and the event is not on the day of the listing");
  if (/\b(?:closed|opens)\b/i.test(notesText(detail.event_date_notes ?? ""))) {
    report('Its notes say "closed" or "opens", so check its days');
  }
  const [last] = [addDays(first, OPEN_RUN_DAYS - 1), open.end, upUntil || open.end].sort();
  return { kind: "ahead", bounds: boundsOf(first, last), dateText: "Daily" };
}

/** The first day of the month that is `months` after the month of `day`. */
function firstOfMonthAfter(day: string, months: number): string {
  return fromSGTWallClock(day).startOf("month").plus({ months }).toFormat("yyyy-MM-dd");
}

/** The first day of the month in which the newest picture of the page was uploaded. */
function newestPicture(detail: SisticDetailResponse): string {
  const files = JSON.stringify(detail).matchAll(/\/files\/(20\d{2}-\d{2})\//g);
  const months = [...files].map(([, month]) => month).sort();
  return `${months.at(-1) ?? ""}-01`;
}

/**
 * Why the run of a page is not certain, or null. An end can be mistyped, and `publish_end_date_time`
 * with it: wizard1226 is up until a year after its last show. `gap` is the days between the page's
 * run and the listing's.
 */
function doubtOfRun(
  detail: SisticDetailResponse,
  dateText: string,
  { firstDate, lastDate }: { firstDate: string; lastDate: string },
  { endDate, isOneDay, gap }: { endDate: string; isOneDay: boolean; gap: number },
): string | null {
  if (isOneDay && gap > LONGEST_GAP_DAYS) return `they are ${gap} days apart`;
  if (!isOneDay && gap > 0) return "the two have no day in common";
  if (isOneDay && dayDiff(lastDate, firstDate) > 365) {
    return `the page has it from ${firstDate} on, and longer than a year`;
  }
  if (lastDate !== endDate && lastDate.slice(4) === endDate.slice(4)) {
    return `${lastDate} is the last day of the listing in another year`;
  }
  if (!isOneRun(dateText)) {
    // "21 Nov & 10 Jul 2027" is on no day between the two.
    const run = { startDate: firstDate, endDate: lastDate };
    const shows = parseOccurrenceText(detail.event_date_notes ?? "", dateText, undefined, run);
    const days = (shows?.occurrences ?? []).map(({ date }) => date).sort();
    if (days.at(-1) !== lastDate) return "that is not one run";
  } else if (!weekdaysFit(dateText, [firstDate, lastDate])) {
    return `${firstDate} or ${lastDate} is another weekday`;
  }
  const isUp = (detail.publish_end_date_time ?? "").slice(0, 10) >= lastDate;
  return isUp ? null : `the page is not up until ${lastDate}`;
}

/** Put the run of the page on the row that the listing made. */
export function applyPageRun(event: ScraperEvent, { kind, bounds, dateText }: PageRun): void {
  const { startDate, endDate } = listedRun(bounds);
  event.start_time = formatSgtIso(startDate!, null);
  event.end_time = formatSgtIso(endDate!, null);
  if (kind === "page") event.raw_date_text = dateText;
}

/** A day later than this after a run is nearer to it in the year before. */
const LONGEST_OVERRUN_DAYS = 183;

/**
 * Whether the year of a show is mistyped (#834). "Wed, 09 Dec 2029" in a run until March 2027 kept
 * its event on the site until then.
 */
function isInMistypedYear(date: string, bounds: RunBounds): boolean {
  const { endDate } = listedRun(bounds);
  return !!endDate && dayDiff(date, endDate) > LONGEST_OVERRUN_DAYS;
}

/** The notes as text. The time-only readers below strip the tags alone. */
function notesText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
}

/** The lines of the notes, without the empty ones. */
export function textLines(html: string): string[] {
  const lines = html.split(/<br\s*\/?>|<\/(?:p|li|div)>|\n/i).map((line) => notesText(line).trim());
  return lines.filter((line) => line !== "");
}

/**
 * The date and times that our own parsers read of a detail page: steps 1 and 1b of
 * `fetchDetailTime`.
 *
 * @param bounds the run of the listing, or that of `pageRun`. A session of a recurring schedule
 *   outside it gives its times and no date, so that the start of the listing stands: the opening
 *   hours of a museum were read as the next session of a show that had ended.
 */
export function parseDetailScheduleLocal(
  detail: SisticDetailResponse,
  bounds: RunBounds,
): ScheduleResult | null {
  // 1. Try multi-session parsing from event_date_notes (most precise)
  //    Handles recurring, specific sessions, grouped dates
  if (detail.event_date_notes) {
    const run = listedRun(bounds);
    let multiSession = parseMultiSessionNotes(
      detail.event_date_notes,
      detail.event_date ?? undefined,
      "sistic",
      run,
    );
    if (multiSession?.endDate && isInMistypedYear(multiSession.endDate, bounds)) {
      const read = parseOccurrenceText(
        detail.event_date_notes,
        detail.event_date ?? "",
        undefined, // `detailOccurrences` names them in the digest
        run,
      );
      const shows = (read?.occurrences ?? []).filter(({ date }) => !isInMistypedYear(date, bounds));
      if (shows.length > 0) multiSession = nextListed(shows, sgtDate(new Date().toISOString()));
    }
    if (multiSession) {
      // Reject dates that fall outside the structured run window — they're
      // either museum gallery opening hours mistakenly matched as sessions
      // or a stale recurring schedule for an ended event. Time-only
      // enrichment still wins because the caller will keep the existing
      // structured start_time when result.date is null.
      if (multiSession.date && (bounds.startDate || bounds.endDate)) {
        const lo = bounds.startDate ? parseSisticRunEnd(bounds.startDate) : null;
        const hi = bounds.endDate ? parseSisticRunEnd(bounds.endDate) : null;
        const md = `${multiSession.date}T00:00:00.000Z`;
        const outOfBounds = (lo && md < lo) || (hi && md > hi);
        if (outOfBounds) {
          return { ...multiSession, date: null, endDate: null, endDay: undefined };
        }
      }
      return multiSession;
    }
  }

  // 1b. Parse `event_date` for an explicit first-session date when it
  // disagrees with `start_date`. SISTIC's listing API often sets
  // `start_date` to the ticket-release / preview day, not the actual
  // first show. The detail API's `event_date` field carries the
  // canonical performance dates as visible on the event page. Examples:
  //   "From Wed, 29 Jul 2026" — Legally Blonde
  //   "Fri, 15 May & Sat, 16 May 2026" — Beatles
  //   "Thu, 26 Nov - Sun, 29 Nov 2026" — Nutcracker
  //   "8 May 2026 - 24 May 2026" — Odissi Festival
  // Without this step the scraper would store start_date and the audit
  // flags wrong_date even though the source page says otherwise.
  //
  // Gate: only fire when event_date_notes is empty OR doesn't look like a
  // schedule. When notes carry recurring/matinee/multi-show prose that
  // step 1 couldn't parse, the start of the event_date range is usually
  // a preview week — DeepSeek (step 2) will pick a safer first-public-show
  // date than blindly returning the range start.
  const notesAreScheduleLike =
    !!detail.event_date_notes && isScheduleText(notesText(detail.event_date_notes).trim());
  if (detail.event_date && !notesAreScheduleLike) {
    const explicit = parseEventDateExplicit(detail.event_date, "sistic", listedStart(bounds));
    if (explicit && explicit.firstDate) {
      // Pull a time from event_date (preferred — same string as the date)
      // or from event_date_notes if present.
      const notes = explicit.time ? "" : notesText(detail.event_date_notes ?? "");
      const hours = dailyHours(notes);
      // `pageRun` says whether a run goes on after the listing's.
      const { endDate = "9999" } = listedRun(bounds);
      return {
        start: explicit.time ?? hours?.start ?? parseTimeToHHMM(notes) ?? "00:00",
        end: hours?.end ?? null,
        date: explicit.firstDate,
        endDate: explicit.lastDate && explicit.lastDate > endDate ? endDate : explicit.lastDate,
      };
    }
  }
  return null;
}

/**
 * What to ask DeepSeek about notes that `parseDetailScheduleLocal` cannot read (step 2),
 * or null when they are no schedule or name no date.
 */
export function detailDeepSeekText(detail: SisticDetailResponse): string | null {
  if (!detail.event_date_notes) return null;
  const rawNotes = notesText(detail.event_date_notes).trim();
  // No date in either field → nothing for DeepSeek to extract (see `hasCalendarDate`).
  if (!isScheduleText(rawNotes) || !hasCalendarDate(`${detail.event_date ?? ""} ${rawNotes}`)) {
    return null;
  }
  // Include the event date range for context so DeepSeek knows the series bounds
  return detail.event_date
    ? `Event date range: ${detail.event_date}\nSchedule: ${rawNotes}`
    : rawNotes;
}

/** A time of day alone, from either field: steps 3 and 4 of `fetchDetailTime`. */
export function parseDetailTimeOnly(detail: SisticDetailResponse): ScheduleResult | null {
  // 3. Simple fallback: extract time only from event_date field
  //    e.g. "Sun, 5 Apr 2026, 2pm" — returns time but no date
  if (detail.event_date) {
    const stripped = detail.event_date.replace(/<[^>]+>/g, " ");
    const range = parseTimeRange(stripped);
    if (range) return { ...range, date: null, endDate: null };
    const single = parseTimeToHHMM(stripped);
    if (single) return { start: single, end: null, date: null, endDate: null };
  }

  // 4. Simple fallback: extract time from event_date_notes plain text
  if (detail.event_date_notes) {
    const stripped = detail.event_date_notes.replace(/<[^>]+>/g, " ");
    const range = parseTimeRange(stripped);
    if (range) return { ...range, date: null, endDate: null };
    const single = parseTimeToHHMM(stripped);
    if (single) return { start: single, end: null, date: null, endDate: null };
  }

  // publish_end_date_time is always "23:59" (expiry, not event time) — skip it
  return null;
}

/**
 * The last day a listing row names. An end with a time of day can be the morning
 * after the last night; SGT midnight is how a bare date is stored.
 */
function lastListedDay(startIso: string, endIso: string): string {
  const dateOnly = sgtInstant(endIso).toFormat("HH:mm") === "00:00";
  return dateOnly ? sgtDate(endIso) : lastSessionDate(startIso, endIso);
}

/** Whether the page has its shows as its date, and no run: "Fri, 8 Jan - Sat 9 Jan 2027, 8pm" (#868). */
export function isDatedByShows(detail: SisticDetailResponse | null | undefined): boolean {
  return parseDatedSchedule(detail?.event_date ?? "", "") !== null;
}

/**
 * The end of a row by its shows, earliest first (#868): that of the last one, when it is on the last
 * day of the row. The hours of a run are those of its next show, which can be another weekday's or the
 * first of the day: a workshop until 6.30pm was over at 12.30pm. A row whose page has its shows as its
 * date ends with them, also when the listing goes on: marklee0127 is on on the 8th and the 9th, and
 * listed until the 10th.
 */
export function endByShows(
  event: ScraperEvent,
  shows: readonly OccurrenceInsert[],
  detail: SisticDetailResponse | null | undefined,
): string | null {
  const end = event.end_time ?? null;
  const last = shows.at(-1);
  if (!end || !last) return end;
  const { date } = last;
  const lastDay = lastListedDay(event.start_time, end);
  const isBefore = date < lastDay && isDatedByShows(detail);
  if (date !== lastDay && !isBefore) return end;
  if (!last.start_time || !last.end_time) {
    // The hour of an earlier show would end the day before this one.
    return isBefore || clockTime(end) ? formatSgtIso(date, null) : end;
  }
  const ends = shows.flatMap(({ date: day, start_time, end_time }) =>
    day === date && start_time && end_time
      ? formatSgtIso(sessionEndDay(day, start_time, end_time), end_time)
      : [],
  );
  return ends.sort().at(-1)!;
}

/** Put what the detail page says of the times on the row that the listing made. */
export function applyDetailSchedule(
  event: ScraperEvent,
  schedule: ScheduleResult,
  nowMs: number,
): void {
  if (!schedule.start) return;
  const existing = event.start_time;
  const dateObj = new Date(existing);
  // Extract date in SGT (UTC+8), not UTC — avoids off-by-1-day when timestamp is midnight SGT
  const existingDateStr = dateObj.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

  // Determine the start date:
  // - If multi-session/recurring returned a specific date, use it
  // - But if the event's original date is in the FUTURE, keep it (only apply time)
  //   This prevents future musicals (CATS Oct 29) from being moved to "next Tuesday"
  let startDate: string;
  if (schedule.date) {
    const originalMs = dateObj.getTime();
    if (originalMs > nowMs) {
      // Event hasn't started yet — keep original date, just apply time
      startDate = existingDateStr;
    } else {
      startDate = schedule.date;
    }
  } else {
    startDate = existingDateStr;
  }

  const { date: normStartDate, time: normStartTime } = normalizeOverflowTime(
    startDate,
    schedule.start,
  );
  event.start_time = `${normStartDate}T${normStartTime}:00+08:00`;

  // Set end_time: use the last session date (or series end) + daily end time
  if (schedule.end) {
    const listedEnd = event.end_time;
    const lastDay =
      schedule.endDate ?? (listedEnd ? lastListedDay(existing, listedEnd) : normStartDate);
    const { date: normEndDate, time: normEndTime } = normalizeOverflowTime(
      schedule.endDay ?? runEndDay(existingDateStr, lastDay, schedule.start, schedule.end),
      schedule.end,
    );
    event.end_time = `${normEndDate}T${normEndTime}:00+08:00`;
  }

  // Fix B: If end_time is same-day midnight UTC and now BEFORE start,
  // it's a date-only marker that's now inverted — clear it
  if (event.end_time) {
    const newStart = new Date(event.start_time).getTime();
    const newEnd = new Date(event.end_time).getTime();
    if (newEnd <= newStart) {
      event.end_time = null;
    }
  }
}

/**
 * Put the detail page's times back on a row that DeepSeek dated. An answer with
 * no time is written at SGT midnight, over the time already read (#443).
 */
export function keepPageTimes(event: ScraperEvent, read: ScheduleResult | undefined): void {
  if (read?.start && read.start !== "00:00" && isSGTMidnight(event.start_time)) {
    const day = sgtDate(event.start_time);
    const lastDay = event.end_time ? sgtDate(event.end_time) : day;
    const start = normalizeOverflowTime(day, read.start);
    event.start_time = `${start.date}T${start.time}:00+08:00`;
    if (read.end) {
      const end = normalizeOverflowTime(runEndDay(day, lastDay, read.start, read.end), read.end);
      event.end_time = `${end.date}T${end.time}:00+08:00`;
    }
  }
  // The answer's end can be the midnight its start day began with.
  if (event.end_time && new Date(event.end_time) < new Date(event.start_time)) {
    event.end_time = null;
  }
}

/**
 * The SGT time of day of a run's start or end, null when the listing gave only
 * the day. `parseSisticDate` writes a day as UTC midnight, `…T00:00:00.000Z`,
 * which an SGT clock reads as 08:00. Every time read from a text is written
 * with `+08:00`, so a real 8am is kept (#438).
 */
function clockTime(iso: string | null | undefined): string | null {
  return iso?.endsWith("T00:00:00.000Z") ? null : extractTimeFromISO(iso);
}

/**
 * Whether the page names more than one show on the one day of the listing (#849):
 * "Sat, 3 Apr 2027, 2.30pm & 7.30pm". The times alone can be in the notes.
 */
export function hasShowsOfOneDay(detail: SisticDetailResponse, bounds: RunBounds): boolean {
  const { startDate, endDate } = listedRun(bounds);
  const shows = showsByDate(detail, "")?.occurrences ?? [];
  return startDate === endDate && shows.length > 1 && shows.every(({ date }) => date === startDate);
}

/** A lost line break of `event_date`: "7.30pmSat, 9 January 2027", "7.30pm28 Feb 2027" (#862). */
const LOST_BREAK = new RegExp(
  String.raw`(?<=\d\s*[ap]m)(?=(?:${WEEKDAY},?\s+)?\d{1,2}\s+${MONTH}\b)`,
  "gi",
);

/** The shows of a page that says nothing but their dates and times. */
function showsByDate(detail: SisticDetailResponse, eventDate: string) {
  const text = `${detail.event_date ?? ""} ${detail.event_date_notes ?? ""}`;
  return parseDatedSchedule(text.replace(LOST_BREAK, " "), eventDate, "sistic");
}

/** "18 & 19 Dec – James Flynn", "• 05 December - Nesia", "8 & 9 January | Dasha Logan". */
const LINE_UP_LINE = new RegExp(
  String.raw`^[^\p{L}\d]*([^–—|:]*?\b(${MONTH})\b(?:\s+\d{4})?)\s*[-–—|:](?!\s*\d)(.*\p{L}.*)$`,
  "iu",
);
const NO_SHOW = /\b(?:closed|cancell?ed|no\s+(?:shows?|performances?))\b/i;

/**
 * The dates of the line-up in a description, or null when it has none (#899). A single dated line in
 * a month can be a special night of a show that is on every week. So a line-up has a month with two.
 */
function lineUpDates(description: string, today: string): string[] | null {
  const lines = textLines(description).flatMap((line) => {
    const [, days, month, who] = LINE_UP_LINE.exec(line) ?? [];
    const dated = `${shortMonths(days ?? "")}: 12am`;
    const isDated = days && !NO_SHOW.test(who) && readPureLines(dated, DATED, DATED_REMARK).whole;
    return isDated ? [{ dated, month: month.slice(0, 3).toLowerCase() }] : [];
  });
  if (new Set(lines.map(({ month }) => month)).size === lines.length) return null;
  // It is of these weeks, and a run can have the same day in two years.
  const yearNear = (month: number, day: number) => {
    const away = (year: number) => Math.abs(dayDiff(ymd(year, month, day), today));
    const year = Number(today.slice(0, 4));
    return [year, year - 1, year + 1].reduce((best, its) => (away(its) < away(best) ? its : best));
  };
  const { sessions } = readPureDates(lines.map(({ dated }) => dated).join("\n"), yearNear);
  return sessions.map(({ date }) => date);
}

/**
 * The weekly shows without those of the weeks that the line-up of the page leaves out (#899). It
 * counts for the months that it has, from today on: what is over is no longer in it.
 */
function byLineUp(
  weekly: OccurrenceInsert[],
  event: ScraperEvent,
  detail: SisticDetailResponse,
): OccurrenceInsert[] {
  const today = sgtDate(new Date().toISOString());
  const dates = lineUpDates(detail.description ?? "", today);
  if (!dates) return weekly;
  const months = new Set(dates.map((date) => date.slice(0, 7)));
  const unknown = dates.filter((day) => day >= today && !weekly.some(({ date }) => date === day));
  if (unknown.length > 0) {
    recordStructureWarning({
      source: "sistic",
      selector: "line-up of a weekly show",
      detail:
        `${event.source_id}: its line-up has ${unknown.join(", ")}, and ` +
        `"${notesText(detail.event_date_notes ?? "").trim()}" has no show on that day, ` +
        "so the site has none either",
      subject: event.source_id,
      url: event.source_url ?? undefined,
      kind: "unwritten",
    });
  }
  return weekly.filter(
    ({ date }) => date < today || !months.has(date.slice(0, 7)) || dates.includes(date),
  );
}

/**
 * The sessions of a run by its detail page: from `event_date_notes`, or with the page's
 * `event_date` when the notes name no day. Null when neither says.
 */
export function detailOccurrences(
  event: ScraperEvent,
  detail: SisticDetailResponse | null,
  listed: RunBounds,
  byPage?: PageRun | null,
): OccurrenceInsert[] | null {
  if (!detail) return null;
  const notes = detail.event_date_notes;
  const bounds = byPage?.bounds ?? listed;
  // The date text of a row that is open every day names one day, and its run is not that day.
  const isDaily = byPage?.kind === "since" || byPage?.kind === "ahead";
  const eventDate = isDaily ? "Daily" : (event.raw_date_text ?? "");
  const run = listedRun(bounds);
  const start = listedStart(bounds);
  const inNotes = notes ? parseOccurrenceText(notes, eventDate, "sistic", run) : null;
  const hasDays = inNotes?.occurrences || inNotes?.weekdays?.length;
  // The shows can stand in `event_date`, "Fri, 8 Jan - Sat 9 Jan 2027, 8pm", or in both: the days
  // there, and "7.30pm" in the notes.
  const parsed = hasDays ? inNotes : (showsByDate(detail, eventDate) ?? inNotes);
  if (byPage?.kind === "ahead" && !parsed?.occurrences && !parsed?.weekdays) {
    return generateOccurrences({
      startDate: run.startDate!,
      endDate: run.endDate!,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      startTime: parsed?.startTime,
      endTime: parsed?.endTime,
    });
  }
  if (!parsed) return null;

  if (parsed.occurrences) {
    // EXPLICIT or GROUPED — occurrences are already materialized
    const left = parsed.occurrences.filter(({ date }) => isInMistypedYear(date, bounds));
    if (left.length > 0) {
      recordStructureWarning({
        source: "sistic",
        selector: "show after the run",
        detail:
          `${event.source_id}: the show of ${left.map(({ date }) => date).join(", ")} is left out, ` +
          `because its run ends on ${listedRun(bounds).endDate} and the year looks mistyped`,
        subject: event.source_id,
        url: event.source_url ?? undefined,
        kind: "unwritten",
      });
    }
    return parsed.occurrences.filter((show) => !left.includes(show));
  }
  if (parsed.weekdays && parsed.weekdays.length > 0) {
    // The run's first day is not on the calendar, in either field. The row
    // waits on today for the backstop, and its weeks do not begin there (#598).
    if (!parsed.startDate && parsed.endDate && !start) return null;
    // RECURRING — need to generate via date range expansion
    const weekly = generateOccurrences({
      ...scheduleDays(event, parsed),
      weekdays: parsed.weekdays,
      startTime: parsed.startTime ?? clockTime(event.start_time) ?? undefined,
      endTime: parsed.endTime ?? clockTime(event.end_time) ?? undefined,
      slots: parsed.slots,
    });
    return byLineUp(weekly, event, detail);
  }
  return null;
}
