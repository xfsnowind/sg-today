/**
 * SISTIC's events API: what a row of the listing says of a run, and the event made
 * of it. The walk over its pages is in `sources/sistic.ts`.
 */
import type { ScraperEvent } from "@sg-today/types";
import { sgtDate } from "../dates/sgt-time.js";
import type { DateSpan } from "../occurrences/occurrence-text-parser.js";
import { asNumber } from "./_price-base.js";
import { parseDateField, parseSisticDate, parseSisticRunEnd } from "./sistic.js";

/** One row as the API sends it. Only `id` is taken for granted. */
export interface SisticEvent {
  id: string;
  title?: string | null;
  alias?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  event_date?: string | null;
  venue_name?: string | null;
  /** "Japan" or "AUS & NZ" on a show there, and null on nearly every other. */
  tag_name?: string | null;
  primary_genre?: string | null;
  min_price?: string | null;
  max_price?: string | null;
  price?: string | null;
  thumb_image?: string | null;
}

/** The first and last day of a run, as the listing writes them: "Sat, 1 Mar 2025". */
export interface RunBounds {
  startDate?: string | null;
  endDate?: string | null;
}

/**
 * True unless `date` (YYYY-MM-DD) falls outside the structured
 * `[start_date, end_date]` run. Missing or unparseable structured fields, or a
 * null date, give no window to judge against — that reads as within.
 */
export function isWithinStructuredRun(
  date: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): boolean {
  if (!date) return true;
  const start = startDate ? parseSisticRunEnd(startDate)?.slice(0, 10) : null;
  const end = endDate ? parseSisticRunEnd(endDate)?.slice(0, 10) : null;
  if (!start || !end) return true;
  return date >= start && date <= end;
}

/**
 * True when the listing's structured `end_date` puts the run's last day today
 * or earlier (SGT). It is read apart from the parsed end_time, so it can
 * confirm that an entry whose end_time passed is really over. Missing or
 * unparseable reads as not over.
 */
export function structuredRunHasEnded(endDate: string | null | undefined, nowMs: number): boolean {
  const end = endDate ? parseSisticRunEnd(endDate)?.slice(0, 10) : null;
  if (!end) return false;
  return end <= sgtDate(new Date(nowMs).toISOString());
}

/**
 * True when `date` (YYYY-MM-DD) is the structured `start_date`'s day and month
 * in a DIFFERENT year — the start year SISTIC's `event_date` leaves out ("Wed,
 * 30 Nov - Fri, 31 Dec 2027"), back-filled from the end by a DB rule. The same
 * shape `preferStructured` (handlers/sistic.ts) overrides on Layer 3; Layer 1
 * never sees the structured fields. False when start_date doesn't parse.
 */
export function contradictsStructuredStartYear(
  date: string | null | undefined,
  startDate: string | null | undefined,
): boolean {
  if (!date) return false;
  const start = startDate ? parseSisticDate(startDate)?.slice(0, 10) : null;
  if (!start) return false;
  return date.slice(5, 10) === start.slice(5, 10) && date.slice(0, 4) !== start.slice(0, 4);
}

/** The listing's own first day of a run, as YYYY-MM-DD. */
export function listedStart(bounds: RunBounds): string | undefined {
  return bounds.startDate ? parseSisticDate(bounds.startDate)?.slice(0, 10) : undefined;
}

/** The run by the listing's own fields, YYYY-MM-DD. */
export function listedRun(bounds: RunBounds): DateSpan {
  const end = bounds.endDate ? parseSisticRunEnd(bounds.endDate)?.slice(0, 10) : undefined;
  return { startDate: listedStart(bounds), endDate: end };
}

/** When a run starts and ends. `missed`: no day could be read, and today stands in for it. */
export interface ListedTimes {
  start: string;
  end: string | null;
  missed: boolean;
}

/**
 * When the listing says that the run starts and ends.
 *
 * @param fromPipeline what `extractDateTime` read of `event_date`, null when that is
 *   no date or one that this row contradicts.
 */
export function sisticListingTimes(
  ev: SisticEvent,
  title: string,
  fromPipeline: [string, string | null] | null,
  nowMs: number,
): ListedTimes {
  // Also names in the digest a day that is not on the calendar (#598).
  const fromParse = parseDateField(ev.event_date, ev.start_date, ev.end_date, title);
  if (fromPipeline) return { start: fromPipeline[0], end: fromPipeline[1], missed: false };
  if (fromParse[0] !== null) return { start: fromParse[0], end: fromParse[1], missed: false };
  // Nothing could be read. `applyDateAutoFix` asks DeepSeek about such a row once the
  // detail pages are read, and about no other: over a date that parseDateField did read,
  // the call would waste tokens and could write a less accurate guess.
  const fallbackDay = new Date(nowMs);
  fallbackDay.setUTCHours(0, 0, 0, 0);
  return { start: fallbackDay.toISOString(), end: null, missed: true };
}

/** The event of one row, from the listing alone. */
export function sisticListingToEvent(
  ev: SisticEvent,
  sourceId: string,
  title: string,
  times: ListedTimes,
): ScraperEvent {
  const priceMin = asNumber(ev.min_price) || null;
  const priceMax = asNumber(ev.max_price) || null;

  const isFree =
    ev.min_price === "0" || (ev.price != null && ev.price.toLowerCase().includes("free"));

  const description = ev.venue_name ? ev.venue_name.trim() || null : null;

  const genre = ev.primary_genre ?? "";
  return {
    title,
    description,
    start_time: times.start,
    end_time: times.end,
    _categoryHint: genre,
    price_min: priceMin,
    price_max: priceMax,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: `https://www.sistic.com.sg/events/${sourceId}`,
    image_url: ev.thumb_image
      ? ev.thumb_image.startsWith("http")
        ? ev.thumb_image
        : `https://www.sistic.com.sg${ev.thumb_image}`
      : null,
    source: "sistic",
    source_id: sourceId,
    source_url: `https://www.sistic.com.sg/events/${sourceId}`,
    raw_date_text: ev.event_date ?? null,
    review_status: null,
  };
}
