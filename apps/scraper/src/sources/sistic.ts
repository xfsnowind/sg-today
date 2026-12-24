import { readErrorMessage } from "@sg-today/supabase-client";
import { asNumber } from "../lib/handlers/_price-base.js";
import {
  floorWhenListingOmitsMin,
  publicPriceFloor,
  regularFloorOverDealTier,
  regularFloorOverPromotion,
} from "../lib/handlers/sistic-price.js";
import {
  fetchJsonRecorded,
  fetchRecorded,
  type RecordFailure,
} from "../lib/fetch/fetch-recorded.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { parseTimeToHHMM, parseTimeRange } from "../lib/dates/date-utils.js";
import {
  parseMultiSessionNotes,
  parseEventDateExplicit,
  endDayFor,
  type ScheduleResult,
} from "../lib/dates/schedule-parser.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { parseDateField, parseSisticDate, parseSisticRunEnd } from "../lib/handlers/sistic.js";
import {
  parseDatedSchedule,
  parseOccurrenceText,
} from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
  runEndDay,
} from "../lib/occurrences/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { recordSweepFailures, type FetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import {
  fromISO,
  fromSGTWallClock,
  SGT,
  sgtDate,
  sgtInstant,
  toUtcIso,
} from "../lib/dates/sgt-time.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { onSaleColumnEnabled } from "../lib/onsale/on-sale-column.js";
import { loadKnownOnSaleIds } from "../lib/onsale/on-sale-state.js";
import { ID_CHUNK, loadUnendedRowIds } from "../lib/store/ended-rows.js";
import { supabase } from "../lib/store/supabase.js";
import { isSGTMidnight, type ScraperEvent } from "@sg-today/types";
import type { OccurrenceInsert } from "@sg-today/types";

// Supabase PostgrestErrors are plain objects, not Error instances, so the
// usual `err instanceof Error ? err.message : String(err)` pattern collapses
// them to "[object Object]" and hides the failure reason.
export function formatErrorReason(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err === null) return "null";
  if (err === undefined) return "undefined";
  if (typeof err !== "object") return String(err);
  const e = err as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
  const parts: string[] = [];
  if (typeof e.code === "string" && e.code) parts.push(e.code);
  if (typeof e.message === "string" && e.message) parts.push(e.message);
  if (typeof e.details === "string" && e.details) parts.push(e.details);
  if (typeof e.hint === "string" && e.hint) parts.push(e.hint);
  if (parts.length > 0) return parts.join(" | ");
  try {
    return JSON.stringify(err);
  } catch {
    return Object.prototype.toString.call(err);
  }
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
function listedStart(bounds: { startDate?: string | null } | undefined): string | undefined {
  return bounds?.startDate ? parseSisticDate(bounds.startDate)?.slice(0, 10) : undefined;
}

/**
 * Split an ISO timestamp like "2026-07-29T20:00:00+08:00" into the
 * date/time pair fetchDetailTime returns. Used when restoring a
 * cached DeepSeek answer — the cache stores ISO so it can be reused
 * across all call sites, and this caller layout-shifts back to its
 * own shape. Returns null if the input doesn't parse.
 *
 * Converts rather than slicing: the cache column is timestamptz, so Supabase
 * hands back UTC ("…T02:00:00+00:00") whatever offset was written. Slicing that
 * string read the UTC clock as SGT and put every cached sistic time 8h early
 * (2026-10-11: 8 live events, super0826 at 02:00 for a 10am show).
 */
function splitIso(iso: string): { date: string; time: string } | null {
  const dt = fromISO(iso);
  if (!dt.isValid) return null;
  const sgt = dt.setZone(SGT);
  return { date: sgt.toFormat("yyyy-MM-dd"), time: sgt.toFormat("HH:mm") };
}

const API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/events";
const DETAIL_API_URL = "https://cms.sistic.com.sg/sistic/docroot/api/event-detail";
/**
 * Confidence `fetchDetailTime` needs before it applies a step-2 DeepSeek
 * answer. One constant because three places must agree on it: the apply gate,
 * the cache read (a cached answer under it is rejected like a fresh one), and
 * the call-log label (`applyFloor`) — they disagreed, and a discarded 75 read
 * `resolved` three runs running.
 */
const DETAIL_APPLY_CONFIDENCE = 80;
// 30 is the API's own ceiling, not a choice: `limit=50` and `limit=100` both
// return an empty body (probed 2026-09-03).
const PAGE_SIZE = 30;
// Headroom over what upstream publishes, NOT a tight fit. This was 11 (= 330
// events), sized when the catalogue was ~300; by 2026-09-03 upstream reported
// total_records 346, so every run silently dropped 16 events — and
// `first=330&limit=30` proved they were reachable all along, led by "Moulin
// Rouge! The Musical", exactly the kind of large-venue show #60 exists to
// surface. The loop already stops on `page * PAGE_SIZE >= totalRecords`, so a
// generous cap costs nothing on a normal run; it is only a runaway guard. The
// alert after the walk fires if upstream ever outgrows this too.
const MAX_PAGES = 40;
const DETAIL_CONCURRENCY = 5;
// Must stay above MAX_PAGES * PAGE_SIZE (1200) or this becomes the binding
// ceiling instead. An event past it is still written, from the listing alone:
// this run reads no start time, release time, public price floor or session
// dates for it, and a stored recurring event keeps the sessions it has (#447).
export const MAX_DETAIL_FETCHES = 1250;

interface SisticEvent {
  id: string;
  title: string;
  alias: string;
  start_date: string;
  end_date: string;
  event_date: string;
  venue_name: string;
  primary_genre: string;
  min_price: string | null;
  max_price: string | null;
  price: string | null;
  thumb_image: string | null;
  tag_name: string | null;
}

interface SisticResponse {
  /** Declared a number; read through `usableTotal`, never trusted. */
  total_records?: unknown;
  data: SisticEvent[];
}

/**
 * How many events the listing holds, or null when page 1 does not say: the
 * field is missing, is not a number, or is below the rows page 1 itself has.
 * Read as 0, a missing count ended the walk after 30 of 346 events (#446).
 */
function usableTotal(raw: unknown, rowsOnPage: number): number | null {
  return typeof raw === "number" && raw >= rowsOnPage ? raw : null;
}

interface SisticDetailResponse {
  event_date?: string | null; // e.g. "Sun, 5 Apr 2026, 2pm" — most reliable time source
  event_date_notes?: string | null; // HTML with detailed schedule
  publish_end_date_time?: string | null; // always 23:59, NOT event time
  /**
   * Ticket release moment, SGT wall-clock with NO offset
   * (`"2026-07-20T15:00:00"`). Present on 100% of upcoming concert details
   * (108/108 sampled 2026-09-02). Historical, not a forecast — SISTIC lists
   * an event only after its sale has started.
   */
  on_sale_date?: string | null;
  /** HTML tier list ("Standard: S$128, S$88<br>Wheelchair : S$38"); read by publicPriceFloor. */
  ticket_pricing?: string | null;
  /** SISTIC's own genre ("Concert", "Family Entertainment"); read by social/live-music. */
  primary_genre?: string | null;
  /** 1 = sold out. A real field, unlike our own hardcoded `is_sold_out`. */
  soldout_status?: number | null;
  /** Discounts (concessions, bundles); read by regularFloorOverPromotion. */
  promotions?: Array<{ title?: string | null }> | null;
}

/**
 * Stands in for the detail of an event MAX_DETAIL_FETCHES skipped, so that no
 * later step requests it. Compared by identity: the API can answer `{}` too.
 */
const SKIPPED_DETAIL: SisticDetailResponse = {};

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
 * Fetch one SISTIC detail payload (#60).
 *
 * Extracted so both `fetchDetailTime` (schedule) and
 * `generateSisticOccurrences` (event_date_notes) share ONE code path; the
 * occurrence pass only calls it for an event the schedule pass did not fetch
 * (#93). Also the only path that keeps the RAW payload, which `on_sale_date` /
 * `soldout_status` need: `fetchDetailTime` discards it and returns a
 * `ScheduleResult`.
 *
 * Returns null when the request fails, which is recorded: both callers swallow
 * what they catch, so a thrown error reached no digest (#94). They read the null as
 * "no observation this run", and mapDetailToTicketFields then deliberately KEEPS the
 * previous `on_sale_at`. So an outage on the one endpoint #60 depends on cannot move
 * any number the digest reports. An answer that is not an event is recorded as well,
 * and returned for whatever it still holds.
 *
 * @param record who is told of a failure, the digest when left out. A scrape judges
 *   its failures together.
 */
export async function fetchDetail(
  alias: string,
  record?: RecordFailure,
): Promise<SisticDetailResponse | null> {
  const url = `${DETAIL_API_URL}?client=1&code=${encodeURIComponent(alias)}`;
  const detail = await fetchJsonRecorded<SisticDetailResponse | null>("sistic", url, {
    headers: { Accept: "application/json" },
    record,
    notJson: {
      selector: "detail API JSON",
      detail: "detail answered 200 with a body that is not JSON",
    },
    isGone: isNoSuchEvent,
  });
  if (!detail.ok) return null;
  const { body } = detail;
  // Every recorded detail has both. The notes and the prices can be missing.
  if (!("alias" in Object(body) || "event_date" in Object(body))) {
    recordStructureWarning({
      source: "sistic",
      selector: "detail API JSON",
      detail: "detail answered 200 without alias or event_date",
      url,
      sample: JSON.stringify(body),
    });
  }
  return body;
}

type GetDetail = (alias: string) => Promise<SisticDetailResponse | null>;

/**
 * SISTIC answers `{"data":[],"header":[]}` for an event it no longer has
 * (gravity1226 on 2026-11-28; social/availability.ts reads it too).
 */
function isNoSuchEvent(body: unknown): boolean {
  const { data } = Object(body);
  return Array.isArray(data) && data.length === 0;
}

/**
 * Fetch the SISTIC event detail for a given alias and return parsed time(s).
 * For multi-session events, returns the next upcoming session.
 *
 * Strategy:
 *  1. parseMultiSessionNotes — handles recurring, specific sessions, grouped dates
 *  2. DeepSeek — for complex schedules that step 1 can't parse (returns full date+time)
 *  3. Simple time extraction from event_date / event_date_notes (time only, no date)
 *
 * @param bounds optional structured run window from the SISTIC listing API
 *   (`start_date` + `end_date` prose like `"Sat, 1 Mar 2025"`). When
 *   `parseMultiSessionNotes` lifts a recurring schedule date that falls
 *   OUTSIDE this window, the date is masked (set to null) so the caller's
 *   structured start_time wins — protects against museum gallery hours
 *   being mistaken for the next session of an ended show.
 */
export async function fetchDetailTime(
  alias: string,
  bounds?: { startDate?: string | null; endDate?: string | null },
  // #60 — out-param rather than a wider return type: ~20 existing assertions
  // read `result!.start` / `result!.date` directly, so changing the return
  // shape would be a MODIFY of an established export. Callers that want the
  // raw payload (for `on_sale_date` / `soldout_status`) pass a sink; callers
  // that do not are byte-identical to before.
  rawSink?: { detail: SisticDetailResponse | null },
  getDetail: GetDetail = fetchDetail,
): Promise<ScheduleResult | null> {
  try {
    const detail = await getDetail(alias);
    if (rawSink) rawSink.detail = detail;
    if (!detail) return null;

    // 1. Try multi-session parsing from event_date_notes (most precise)
    //    Handles recurring, specific sessions, grouped dates
    if (detail.event_date_notes) {
      const multiSession = parseMultiSessionNotes(
        detail.event_date_notes,
        detail.event_date ?? undefined,
        "sistic",
      );
      if (multiSession) {
        // Reject dates that fall outside the structured run window — they're
        // either museum gallery opening hours mistakenly matched as sessions
        // or a stale recurring schedule for an ended event. Time-only
        // enrichment still wins because the caller will keep the existing
        // structured start_time when result.date is null.
        if (multiSession.date && (bounds?.startDate || bounds?.endDate)) {
          const lo = bounds?.startDate ? parseSisticRunEnd(bounds.startDate) : null;
          const hi = bounds?.endDate ? parseSisticRunEnd(bounds.endDate) : null;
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
    const notesAreScheduleLike = (() => {
      if (!detail.event_date_notes) return false;
      const stripped = detail.event_date_notes
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return isScheduleText(stripped);
    })();
    if (detail.event_date && !notesAreScheduleLike) {
      const explicit = parseEventDateExplicit(detail.event_date, "sistic", listedStart(bounds));
      if (explicit && explicit.firstDate) {
        // Pull a time from event_date (preferred — same string as the date)
        // or from event_date_notes if present.
        let start = explicit.time ?? null;
        if (!start && detail.event_date_notes) {
          const stripped = detail.event_date_notes
            .replace(/<[^>]+>/g, " ")
            .replace(/&amp;/g, "&")
            .replace(/&nbsp;/g, " ")
            .replace(/\s+/g, " ");
          start = parseTimeToHHMM(stripped);
        }
        return {
          start: start ?? "00:00",
          end: null,
          date: explicit.firstDate,
          endDate: explicit.lastDate,
        };
      }
    }

    // 2. If event_date_notes has schedule-like content that step 1 couldn't parse,
    //    use DeepSeek for full date+time extraction (before falling back to time-only)
    if (detail.event_date_notes && process.env.DEEPSEEK_API_KEY) {
      const rawNotes = detail.event_date_notes
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      // No date in either field → nothing for DeepSeek to extract; fall through
      // to the free time parsers below (see `hasCalendarDate`).
      if (isScheduleText(rawNotes) && hasCalendarDate(`${detail.event_date ?? ""} ${rawNotes}`)) {
        // Failure-aware entry point: only the reason tells us whether a
        // no-answer is worth remembering.
        const { callDeepSeekWithFailure } = await import("../lib/deepseek/deepseek.js");
        const { getCachedDeepSeekDate, putCachedDeepSeekDate } =
          await import("../lib/deepseek/deepseek-cache.js");
        const { answerToCache, classifyCachedDate } =
          await import("../lib/deepseek/deepseek-answer-policy.js");
        const { recordDateCacheHit } = await import("../lib/deepseek/deepseek-stats.js");

        // Include the event date range for context so DeepSeek knows the series bounds
        const contextText = detail.event_date
          ? `Event date range: ${detail.event_date}\nSchedule: ${rawNotes}`
          : rawNotes;

        // That range is rendered without the start year ("Thu, 05 Mar - Fri,
        // 26 Mar 2027" for a run from 5 Mar 2026), and the model back-fills it
        // from the end exactly as the Layer 1 rule did — `lite_batiktotebag03`
        // holds a confidence-95 2027-03-05 for that reason. Such a date is
        // masked like an out-of-bounds recurring one above: the times stand,
        // the caller keeps its own date. Steps 1 and 1b are not masked — step
        // 1 reads the notes, and its next session can land on start_date's day
        // a year on for real (`lite_coolcats12`, 2026-12-04).
        const unlessBackfilled = (r: ScheduleResult): ScheduleResult =>
          contradictsStructuredStartYear(r.date, bounds?.startDate)
            ? { ...r, date: null, endDate: null, endDay: undefined }
            : r;

        // Cross-cron answer cache. Cache stores ISO timestamps so we
        // can invert to the {start, end, date, endDate} shape this
        // function returns — same parts, different layout.
        let cached = null;
        try {
          cached = await getCachedDeepSeekDate("sistic", contextText);
        } catch (err) {
          console.warn(
            `[sistic] deepseek_date_cache read failed:`,
            err instanceof Error ? err.message : String(err),
          );
        }
        // Asked before; the answer was that this prose carries no clock time.
        // SKIP THE CALL ONLY — deliberately not an early `return null`.
        //
        // Steps 3 and 4 below run `parseTimeRange` / `parseTimeToHHMM` over
        // `event_date` and `event_date_notes`; they cost nothing and know
        // nothing about DeepSeek. A fresh negative answer falls through to them
        // (nothing returns on that path), so a CACHED negative has to fall
        // through too — otherwise the cache starts suppressing local parsers
        // that still work, and a token fix quietly costs dates. Pinned by
        // "fetchDetailTime — cached negative answer".
        const cachedClass = classifyCachedDate(cached);
        const knownNoTime = cachedClass === "no-date";
        // A dated answer below the bar was paid for and rejected once already;
        // the cached copy is rejected the same way, and falls through for the
        // same reason a cached negative does. The bar was never checked here
        // before, because no row under 80 had ever been written.
        const knownBelowBar =
          cachedClass === "answer" && (cached?.confidence ?? 0) < DETAIL_APPLY_CONFIDENCE;
        const knownUnusable = knownNoTime || knownBelowBar;
        if (knownNoTime) {
          recordDateCacheHit("sistic");
          console.log(`[sistic] cache hit (known no-time): "${alias}" — skipping call`);
        }
        if (knownBelowBar) {
          recordDateCacheHit("sistic");
          console.log(
            `[sistic] cache hit (confidence ${cached?.confidence}, below ${DETAIL_APPLY_CONFIDENCE}): "${alias}" — skipping call`,
          );
        }
        if (!knownUnusable && cached && cached.startTime) {
          recordDateCacheHit("sistic");
          const startParts = splitIso(cached.startTime);
          const endParts = cached.endTime ? splitIso(cached.endTime) : null;
          if (startParts) {
            console.log(`[sistic] cache hit: "${alias}" → ${startParts.date} ${startParts.time}`);
            return unlessBackfilled({
              start: startParts.time,
              end: endParts?.time ?? null,
              date: startParts.date,
              endDate: endParts?.date ?? null,
              endDay: endDayFor(endParts?.time ?? null, endParts?.date ?? null),
            });
          }
        }

        // `alias` is the SISTIC event code — the only event identifier this
        // detail-fetch path holds (the title lives on the listing row). Same
        // label the surrounding log lines already use. `applyFloor`: this
        // site's accept/reject reaches no digest section, so the call-log label
        // is the only report of it and has to use the bar applied below.
        const { response: dsResult, failure } = knownUnusable
          ? { response: null, failure: undefined }
          : await callDeepSeekWithFailure("sistic", contextText, {
              title: alias,
              applyFloor: DETAIL_APPLY_CONFIDENCE,
              // The times go through `normalizeOverflowTime`.
              keepHoursPastMidnight: ["start_time", "end_time"],
            });

        // The answer as given, whatever its confidence — the cache stores what
        // was said, and the bar is applied on the way out, fresh or cached.
        const extracted = dsResult?.extracted;
        const answerStart = extracted?.start_date
          ? `${extracted.start_date}T${extracted.start_time ?? "00:00"}:00+08:00`
          : null;
        const answerEnd =
          extracted?.end_date && extracted.end_time
            ? `${extracted.end_date}T${extracted.end_time}:00+08:00`
            : null;
        /**
         * Persist whatever the shared policy allows, on BOTH exits.
         *
         * The write used to sit inside the resolved branch only, so a confident
         * "this prose carries no clock time" answer — and a truncation — were
         * re-bought on every scrape. 2026-09-05: `axs-mone-2026` spent 1,319
         * tokens, hit the 800-token ceiling, logged `failed`, stored nothing.
         *
         * `floor: 0`: this site applies at DETAIL_APPLY_CONFIDENCE, so an answer
         * under it buys nothing, and at the default floor (80) nothing under it
         * was stored either — billed every run. `cskypark2018`, 2026-12-02..04:
         * ~2,100 tokens a run in the 70-79 band. The same choice 386a8a8f made
         * for the occurrence backstop, which also applies at 80. What it gives
         * up: a re-ask that might have come back confident, for up to
         * CACHE_TTL_DAYS unless the upstream text changes (the text is the key).
         *
         * The row sits under the plain "sistic" key, which auto-fix.ts also
         * reads and applies from 70. They cannot meet: this key is the detail
         * payload ("Event date range: …\nSchedule: …", or the notes prose),
         * while auto-fix keys on the listing's `raw_date_text`.
         */
        const remember = async (): Promise<void> => {
          if (knownUnusable) return; // the row is already there
          const row = answerToCache({
            response: dsResult,
            failure,
            startTime: answerStart,
            endTime: answerEnd,
            floor: 0,
          });
          if (!row) return;
          try {
            await putCachedDeepSeekDate("sistic", contextText, row);
          } catch (err) {
            console.warn(
              `[sistic] deepseek_date_cache write failed:`,
              err instanceof Error ? err.message : String(err),
            );
          }
        };
        if (
          dsResult &&
          dsResult.confidence >= DETAIL_APPLY_CONFIDENCE &&
          dsResult.extracted.start_date
        ) {
          console.log(
            `[sistic] DeepSeek resolved "${alias}" → ${dsResult.extracted.start_date} ${dsResult.extracted.start_time} (confidence: ${dsResult.confidence})`,
          );

          // No phase-2 rule learning here — deliberately. This site mines a TIME
          // out of `rawNotes` prose (the DATE already came from `event_date`,
          // which is why the call is gated on `isScheduleText(rawNotes)`), but
          // rules for sistic execute at the listing loop below on
          // `ev.event_date`. So neither candidate training text works: prose is
          // never handed to `tryRules` for this source, and `event_date` carries
          // no clock time in 0 of 16 measured live events — the one thing this
          // call wants. Every phase-2 call here was pure spend; see
          // tests/lib/inline-rule-learning-text.test.ts for the four-commit
          // history and CLAUDE.md's "must be able to pay for itself" principle.
          //
          // sistic DOES still learn rules — via applyDateAutoFix below, which
          // trains on `event.raw_date_text` (= `ev.event_date`, the execution
          // stream). That is where the surviving active rules came from.

          await remember();
          return unlessBackfilled({
            start: dsResult.extracted.start_time ?? "00:00",
            end: dsResult.extracted.end_time ?? null,
            date: dsResult.extracted.start_date,
            endDate: dsResult.extracted.end_date ?? null,
            endDay: endDayFor(dsResult.extracted.end_time, dsResult.extracted.end_date),
          });
        }
        await remember();
      }
    }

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
  } catch {
    // swallow errors for individual detail fetches
  }
  return null;
}

/**
 * Check if a start_time looks like it has no real time info or a suspicious
 * early-morning time (00:00–06:59 SGT).  These events need enrichment from
 * the detail API which has authoritative session times.
 *
 * Covers: midnight UTC placeholders ("T00:00:00.000Z"), midnight SGT, and
 * bad DB-rule times like 03:00 SGT.
 */
export function needsTimeEnrichment(startTime: string): boolean {
  // Midnight UTC placeholder — no time info at all
  if (startTime.endsWith("T00:00:00.000Z")) return true;

  // Parse and check SGT hour: 00:00–06:59 SGT is suspicious
  const d = new Date(startTime);
  if (isNaN(d.getTime())) return true;
  // Convert to SGT (UTC+8)
  const sgtHour = (d.getUTCHours() + 8) % 24;
  return sgtHour >= 0 && sgtHour < 7;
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
 * The last day a listing row names. An end with a time of day can be the morning
 * after the last night; SGT midnight is how a bare date is stored.
 */
function lastListedDay(startIso: string, endIso: string): string {
  const dateOnly = sgtInstant(endIso).toFormat("HH:mm") === "00:00";
  return dateOnly ? sgtDate(endIso) : lastSessionDate(startIso, endIso);
}

/**
 * Put the detail page's times back on a row that DeepSeek dated. An answer with
 * no time is written at SGT midnight, over the time already read (#443).
 */
function keepPageTimes(event: ScraperEvent, read: ScheduleResult | undefined): void {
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
 * Patch the start_time of events that have no real time or a suspicious
 * early-morning time by fetching the SISTIC detail API.
 * At most DETAIL_CONCURRENCY requests are open at once.
 *
 * @param boundsMap optional alias→bounds map carrying the structured
 *   `start_date`/`end_date` prose so `fetchDetailTime` can mask
 *   recurring-schedule dates that fall outside the structured run.
 */
export async function enrichWithDetailTimes(
  inserts: ScraperEvent[],
  aliasMap: Map<string, number>,
  boundsMap?: Map<string, { startDate?: string | null; endDate?: string | null }>,
  // #60 — when provided, every detail payload fetched here is also recorded
  // (keyed by source_id, same as aliasMap) so the caller can map ticket state
  // without paying for a second round of requests. An event past
  // MAX_DETAIL_FETCHES gets SKIPPED_DETAIL.
  detailSink?: Map<string, SisticDetailResponse>,
  // #60 — source_ids whose release time is already stored, from
  // `loadKnownOnSaleIds`. Omit it and this function behaves exactly as it did
  // before #60 (time enrichment only), which is how the 78 assertions in
  // tests/sources/sistic.test.ts call it.
  knownOnSaleIds?: Set<string>,
  // #443 — what each detail page gave, keyed by source_id. Only this says
  // whether a row's date was read: a time on a placeholder day looks real.
  readingSink?: Map<string, ScheduleResult>,
  getDetail: GetDetail = fetchDetail,
): Promise<void> {
  // Collect events that need time enrichment (midnight or suspicious
  // early-morning SGT) or whose release time we have never captured (#60).
  const candidates: { idx: number; alias: string }[] = [];
  let skippedForBudget = 0;
  // Split so the log distinguishes the two triggers: this count IS the number
  // of detail requests, and it is the only signal that proves the incremental
  // gate works in production (run twice, the on-sale half should collapse).
  let forTime = 0;
  let forOnSale = 0;
  for (const [alias, idx] of aliasMap) {
    const ev = inserts[idx];
    // `alias` IS the source_id — aliasMap is built with `aliasMap.set(sourceId, …)`
    // and the parameter name is historical. Time enrichment stays the first
    // condition so its behaviour is unchanged when no known-id set is passed.
    const needsTime = needsTimeEnrichment(ev.start_time);
    const needsOnSale = knownOnSaleIds != null && !knownOnSaleIds.has(alias);
    if (!needsTime && !needsOnSale) continue;
    // Asked only of rows that want a fetch: a row past the cap that needs none
    // lost nothing, so it is not a skipped event (#341).
    if (candidates.length >= MAX_DETAIL_FETCHES) {
      skippedForBudget += 1;
      detailSink?.set(alias, SKIPPED_DETAIL);
      continue;
    }
    candidates.push({ idx, alias });
    if (needsTime) forTime += 1;
    else forOnSale += 1;
  }

  // 🚨 A silent truncation here is indistinguishable from "that's all there
  // was": `candidates.length` would read as exactly MAX_DETAIL_FETCHES, which
  // looks like an answer rather than a ceiling. CLAUDE.md: scraper failures
  // must never be silent. The budget now sits above the listing walk's own
  // ceiling, so this should not fire — which is exactly why it must say so
  // loudly if it ever does.
  if (skippedForBudget > 0) {
    const detail =
      `detail budget exhausted at ${MAX_DETAIL_FETCHES} — ` +
      `${skippedForBudget} events skipped this run`;
    console.error(`[sistic] ${detail}`);
    // Same reason as the listing cap above: a ceiling that reports success has
    // to reach the digest, not just stdout.
    recordStructureWarning({
      source: "sistic",
      selector: "detailFetchBudget",
      detail,
      url: DETAIL_API_URL,
      truncation: "budget",
    });
  }

  console.log(
    `[sistic] Fetching ${candidates.length} event details ` +
      `(${forTime} need a start time, ${forOnSale} need a release time)`,
  );

  const enriched = await mapWithConcurrency(
    candidates,
    DETAIL_CONCURRENCY,
    async ({ idx, alias }) => {
      const bounds = boundsMap?.get(alias);
      const rawSink = detailSink ? { detail: null as SisticDetailResponse | null } : undefined;
      const result = await fetchDetailTime(alias, bounds, rawSink, getDetail);
      if (detailSink && rawSink?.detail) detailSink.set(alias, rawSink.detail);
      if (!result || !result.start) return;
      readingSink?.set(alias, result);

      const existing = inserts[idx].start_time;
      const dateObj = new Date(existing);
      // Extract date in SGT (UTC+8), not UTC — avoids off-by-1-day when timestamp is midnight SGT
      const existingDateStr = dateObj.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

      // Determine the start date:
      // - If multi-session/recurring returned a specific date, use it
      // - But if the event's original date is in the FUTURE, keep it (only apply time)
      //   This prevents future musicals (CATS Oct 29) from being moved to "next Tuesday"
      const nowMs = Date.now();
      let startDate: string;
      if (result.date) {
        const originalMs = dateObj.getTime();
        if (originalMs > nowMs) {
          // Event hasn't started yet — keep original date, just apply time
          startDate = existingDateStr;
        } else {
          startDate = result.date;
        }
      } else {
        startDate = existingDateStr;
      }

      const { date: normStartDate, time: normStartTime } = normalizeOverflowTime(
        startDate,
        result.start,
      );
      inserts[idx].start_time = `${normStartDate}T${normStartTime}:00+08:00`;

      // Set end_time: use the last session date (or series end) + daily end time
      if (result.end) {
        const listedEnd = inserts[idx].end_time;
        const lastDay =
          result.endDate ?? (listedEnd ? lastListedDay(existing, listedEnd) : normStartDate);
        const { date: normEndDate, time: normEndTime } = normalizeOverflowTime(
          result.endDay ?? runEndDay(existingDateStr, lastDay, result.start, result.end),
          result.end,
        );
        inserts[idx].end_time = `${normEndDate}T${normEndTime}:00+08:00`;
      }

      // Fix B: If end_time is same-day midnight UTC and now BEFORE start,
      // it's a date-only marker that's now inverted — clear it
      if (inserts[idx].end_time) {
        const newStart = new Date(inserts[idx].start_time).getTime();
        const newEnd = new Date(inserts[idx].end_time!).getTime();
        if (newEnd <= newStart) {
          inserts[idx].end_time = null;
        }
      }

      const dateInfo = result.date ? ` [session: ${result.date}]` : "";
      const endInfo = result.end ? ` (end: ${result.end})` : "";
      console.log(
        `[sistic] Enriched "${inserts[idx].title?.slice(0, 40)}" → ${inserts[idx].start_time}${endInfo}${dateInfo}`,
      );
    },
  );
  // A failed request is a null. What is thrown is a bug in here, and fails the run.
  const thrown = enriched.find((result) => result instanceof Error);
  if (thrown) throw thrown;
}

/**
 * For each recurring SISTIC event, generate occurrences from the detail
 * payload's `event_date_notes`, or from its `event_date` when it has no notes.
 * Sets `is_recurring`, `recurrence_pattern`, and `_pendingOccurrences` on
 * matching inserts.
 *
 * @param details payloads already fetched this run, keyed by source_id. An
 *   event without one is requested here, including one whose earlier request
 *   failed: a missing `event_date_notes` writes a recurring event to the DB as
 *   non-recurring until the next scrape.
 * @param boundsMap the listing's own start and end of each run, as for
 *   `enrichWithDetailTimes`.
 */
export async function generateSisticOccurrences(
  inserts: ScraperEvent[],
  aliasMap: Map<string, number>,
  details?: ReadonlyMap<string, SisticDetailResponse>,
  boundsMap?: ReadonlyMap<string, { startDate?: string | null; endDate?: string | null }>,
  getDetail: GetDetail = fetchDetail,
): Promise<void> {
  for (const [alias, idx] of aliasMap) {
    const ev = inserts[idx];

    // Check if this event should have occurrences generated
    if (
      !shouldGenerateOccurrences({
        source: ev.source,
        start_time: ev.start_time,
        end_time: ev.end_time,
        raw_date_text: ev.raw_date_text,
      })
    ) {
      continue;
    }

    // `getDetail` records and returns null on any failure, so nothing throws.
    const detail = details?.get(alias) ?? (await getDetail(alias));
    const notes = detail?.event_date_notes;
    const eventDate = ev.raw_date_text ?? "";
    const start = listedStart(boundsMap?.get(alias));
    // Without notes the shows can stand in `event_date`: "Fri, 8 Jan - Sat 9 Jan 2027, 8pm".
    const parsed = notes
      ? parseOccurrenceText(notes, eventDate, "sistic", start)
      : parseDatedSchedule(detail?.event_date ?? "", eventDate, "sistic");
    if (!parsed) continue;

    let occurrences: OccurrenceInsert[] | undefined;

    if (parsed.occurrences) {
      // EXPLICIT or GROUPED — occurrences are already materialized
      occurrences = parsed.occurrences;
    } else if (parsed.weekdays && parsed.weekdays.length > 0) {
      // The run's first day is not on the calendar, in either field. The row
      // waits on today for the backstop, and its weeks do not begin there (#598).
      if (!parsed.startDate && parsed.endDate && !start) continue;
      // RECURRING — need to generate via date range expansion
      // Derive start/end dates from event's start_time/end_time
      const startDate = parsed.startDate ?? sgtDate(ev.start_time);
      const endDate =
        parsed.endDate ?? (ev.end_time ? lastSessionDate(ev.start_time, ev.end_time) : startDate);

      occurrences = generateOccurrences({
        startDate,
        endDate,
        weekdays: parsed.weekdays,
        startTime: parsed.startTime ?? clockTime(ev.start_time) ?? undefined,
        endTime: parsed.endTime ?? clockTime(ev.end_time) ?? undefined,
        slots: parsed.slots,
      });
    }

    // Only flip is_recurring after we have at least one materialised
    // occurrence — otherwise the event would be persisted as recurring
    // with an empty event_occurrences row set (the occurrence_empty bug).
    if (occurrences && occurrences.length > 0) {
      ev.is_recurring = true;
      ev.recurrence_pattern = ev.raw_date_text ?? null;
      ev._pendingOccurrences = occurrences;
    }
  }
}

/**
 * Mark the events that MAX_DETAIL_FETCHES skipped as recurring where their
 * stored row is. This run reads no session dates for them, and upsert.ts writes
 * a missing `is_recurring` as false, so the site would list a Saturday show on
 * every day of its run. Only a row with a session from today on (`!inner`): the
 * site shows a recurring event by those alone.
 *
 * @returns `kept`: the source_ids it marked. `unread`: those whose stored flag it
 *   could not read. The caller must not write them: once stored as false, the
 *   flag is lost for later runs too.
 */
async function keepStoredRecurring(
  skipped: ScraperEvent[],
): Promise<{ kept: Set<string>; unread: Set<string> }> {
  const kept = new Set<string>();
  const unread = new Set<string>();
  const today = sgtDate(new Date().toISOString());
  for (let i = 0; i < skipped.length; i += ID_CHUNK) {
    const ids = skipped.slice(i, i + ID_CHUNK).map((ev) => ev.source_id);
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id, event_occurrences!inner(id)")
      .eq("source", "sistic")
      .eq("is_recurring", true)
      .gte("event_occurrences.date", today)
      .in("source_id", ids);
    if (error) {
      recordStructureWarning({
        source: "sistic",
        selector: "stored recurring flags read",
        detail:
          "stored recurring flags not read, so some events past the detail cap were " +
          "not written this run; a stored one keeps its row",
        sample: readErrorMessage(error, status),
        kind: "database",
      });
      for (const id of ids) unread.add(id);
      continue;
    }
    for (const row of data ?? []) kept.add(row.source_id as string);
  }
  for (const ev of skipped) if (kept.has(ev.source_id)) ev.is_recurring = true;
  return { kept, unread };
}

export const scrapeSistic = defineSource({
  source: "sistic",
  listing: "complete",
  /**
   * All detail pages of a run are one sweep: a few that answer 404 are withdrawn
   * events, most of them mean that the API moved (#601). A single page that is refused
   * or times out escalates too, since its show loses its time and its sessions.
   */
  async collect() {
    const asked = new Set<string>();
    // The occurrence pass asks a page that failed a second time.
    const answered = new Set<string>();
    const failed: Array<Omit<FetchFailure, "count">> = [];
    try {
      return await collectSistic(async (alias) => {
        asked.add(alias);
        const detail = await fetchDetail(alias, (failure) => {
          failed.push(failure);
          if (failure.status === 404) answered.add(alias);
        });
        if (detail) answered.add(alias);
        return detail;
      });
    } finally {
      recordSweepFailures(failed, asked.size, { fewEscalate: true, answered: answered.size });
    }
  },
});

async function collectSistic(getDetail: GetDetail): Promise<Collected | null> {
  const inserts: ScraperEvent[] = [];
  // PR 6c follow-up — events whose extractDateTime pipeline AND
  // parseDateField BOTH bottomed out (all three of event_date / start_date
  // / end_date unparseable). enrichWithDetailTimes can still recover a real
  // date and time from the detail API; the post-enrichment pass below removes
  // recovered events from this Set (Fix A). After the expired filter,
  // we hand the still-stuck events to applyDateAutoFix (Fix C).
  // Same intent as GBTB / NParks / SportsHub but uses a Set because the
  // bottom-out decision happens at insertion time while enrichment +
  // applyDateAutoFix have to run later in the pipeline. The retired
  // "extraction_fallback" review_status used to route these to the
  // deleted 5:00 SGT cron.
  const needsAutoFix = new Set<ScraperEvent>();
  const seen = new Set<string>();
  // Maps alias → index in inserts array, for use by enrichWithDetailTimes
  const aliasMap = new Map<string, number>();
  // Maps alias → structured run window prose. Threaded into fetchDetailTime
  // so the recurring-schedule branch of parseMultiSessionNotes can be
  // bound-masked (audit 2026-06-21 P1a-Fix-1).
  const boundsMap = new Map<string, { startDate?: string | null; endDate?: string | null }>();

  let page = 0;
  // null until page 1 gives a usable count, and after it when it gives none.
  let totalRecords: number | null = null;
  // Every id the listing named, against upstream's total_records: the
  // abandoned-row check runs only when the walk reached it (PR #194 review).
  // Ids, not rows: a row can come twice and hide another (see `rereads`).
  const listedIds = new Set<string>();
  // SISTIC sorts by start date and breaks ties differently per request, so a
  // tie across a page boundary can repeat one event and skip its neighbour. On
  // 2026-12-24 `first=210` began with the row that ended the page before, and
  // `life0227`, on sale, was in no page. A page that repeats an event queues one
  // read centred on that boundary, made only if events are still missing.
  const rereads: number[] = [];

  while (true) {
    const walking = page < MAX_PAGES && (totalRecords === null || page * PAGE_SIZE < totalRecords);
    if (!walking && (totalRecords === null || listedIds.size >= totalRecords)) break;
    const offset = walking ? page * PAGE_SIZE : rereads.shift();
    if (offset === undefined) break;
    const where = walking ? `page ${page + 1}` : `the second read at record ${offset}`;
    const url = `${API_URL}?client=1&first=${offset}&limit=${PAGE_SIZE}`;

    const listing = await fetchRecorded(
      "sistic",
      url,
      {
        headers: { Accept: "application/json" },
        record: (failure) => {
          if (failure.status !== 404) return recordListingFailure(failure);
          // A line of its own, not that of `recordListingFailure`: it says how
          // much of the listing was read before the page that is missing.
          recordStructureWarning({
            source: "sistic",
            selector: "events API page",
            detail:
              `listing ${where} answered HTTP 404 and ended the walk: read ` +
              `${listedIds.size} of ${totalRecords ?? "an unknown number of"} records`,
            url,
            kind: "listing-404",
          });
        },
      },
      // A body that is not JSON is recorded as a fetch failure here, not as the
      // structure warning of `fetchJsonRecorded`.
      (res) => res.json() as Promise<SisticResponse>,
    );
    if (!listing.ok) {
      // `break` truncates the page walk, so a broken page 3 loses every
      // later event exactly the way the MAX_PAGES cap did (c590b35e: 16
      // events per round, Moulin Rouge! never ingested). A console line
      // reaches nobody; the digest has to carry it.
      if (listing.status) console.warn(`[sistic] HTTP ${listing.status} on ${where}`);
      else console.error(`[sistic] Fetch error on ${where}: ${listing.cause}`);
      break;
    }
    const data = listing.body;

    const events: SisticEvent[] = data.data ?? [];
    if (page === 0) {
      totalRecords = usableTotal(data.total_records, events.length);
      console.log(`[sistic] Total records reported: ${totalRecords ?? "none usable"}`);
      if (totalRecords === null) {
        recordStructureWarning({
          source: "sistic",
          selector: "events API total_records",
          detail:
            "page 1 has no usable total_records, so the run cannot tell whether it read the " +
            "whole listing",
          url,
          sample:
            `total_records ${JSON.stringify(data.total_records)} over ${events.length} rows; ` +
            `fields: ${Object.keys(data).join(", ")}`,
        });
      }
    }

    if (events.length === 0) {
      // Short of total_records, an empty page is a gap in the listing (a
      // transient fault or an error body), not its end.
      if (totalRecords !== null && offset < totalRecords) {
        recordStructureWarning({
          source: "sistic",
          selector: "events API data",
          detail:
            `${where} came back empty at record ${offset} of ${totalRecords}, ` +
            `before the listing's last page`,
          url,
        });
      }
      break;
    }
    const ids = events.map((ev) => ev.alias || ev.id);
    if (walking && ids.some((id) => listedIds.has(id))) rereads.push(offset - PAGE_SIZE / 2);
    for (const id of ids) listedIds.add(id);
    const seenBefore = seen.size;

    for (const ev of events) {
      const title = (ev.title ?? "").trim().replace(/\n/g, " ").replace(/\s+/g, " ");
      if (!title) continue;

      const sourceId = ev.alias || ev.id;
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      // Try extractDateTime pipeline (DB rules → shared parsers → source handler).
      // Pass structured start_date / end_date as hints so the SISTIC handler
      // can prefer them over event_date's end-anchored inferred year (audit
      // 2026-06-21: 19 rows landed with year+1 because the structured fields
      // were ignored).
      const extracted = ev.event_date
        ? await extractDateTime(ev.event_date, "sistic", {
            startDate: ev.start_date,
            endDate: ev.end_date,
          })
        : null;
      // A pipeline date OUTSIDE the structured run window is wrong by the same
      // rule parseDateField applies to event_date endpoints (P1a-Fix-2). Layer 1
      // DB rules ignore the structured hints: on 2026-10-11 the learned rule
      // `multi_day_date_range_with_weekdays` put "Fri, 15 May - Sat, 27 Feb 2027"
      // at 2027-05-15 — after its own end — on 22 live events. Discard it and
      // let parseDateField (structured year) decide.
      //
      // The window can't catch a run longer than a year: on 2026-12-04 the same
      // rule put "Wed, 30 Nov - Fri, 31 Dec 2027" (start_date 30 Nov 2022) at
      // 2027-11-30, INSIDE its window — SkyPark, open daily since 2022, listed
      // as opening in 2027, plus 22 more of 302 live events. Start_date's own
      // day in another year is that miss, so it is discarded the same way.
      const pipelineUsable =
        extracted != null &&
        isWithinStructuredRun(extracted.date, ev.start_date, ev.end_date) &&
        !contradictsStructuredStartYear(extracted.date, ev.start_date);
      const fromPipeline =
        pipelineUsable && (extracted?.start || extracted?.date) ? scheduleToISO(extracted) : null;
      // Also names in the digest a day that is not on the calendar (#598).
      const fromParse = parseDateField(ev.event_date, ev.start_date, ev.end_date, title);
      // Fix B — pipelineMissed fires only when BOTH the pipeline AND
      // parseDateField bottomed out (all inputs unparseable). When
      // parseDateField recovered a real ISO from structured start_date /
      // end_date columns, we pass it through and skip applyDateAutoFix —
      // sending it through DeepSeek would waste tokens and risk
      // overwriting a correct structured date with a less-accurate guess.
      // Bottom-out events get today's UTC midnight as a placeholder
      // start_time and the autofix loop runs DeepSeek on them after
      // enrichWithDetailTimes.
      const pipelineMissed = fromPipeline === null && fromParse[0] === null;
      let startTime: string;
      let endTime: string | null;
      if (fromPipeline) {
        [startTime, endTime] = fromPipeline;
      } else if (fromParse[0] !== null) {
        startTime = fromParse[0];
        endTime = fromParse[1];
      } else {
        const fallbackDay = new Date();
        fallbackDay.setUTCHours(0, 0, 0, 0);
        startTime = fallbackDay.toISOString();
        endTime = null;
      }

      const priceMin = asNumber(ev.min_price) || null;
      const priceMax = asNumber(ev.max_price) || null;

      const isFree =
        ev.min_price === "0" || (ev.price != null && ev.price.toLowerCase().includes("free"));

      const description = ev.venue_name ? ev.venue_name.trim() || null : null;

      const genre = ev.primary_genre ?? "";
      aliasMap.set(sourceId, inserts.length);
      boundsMap.set(sourceId, { startDate: ev.start_date, endDate: ev.end_date });
      const event: ScraperEvent = {
        title,
        description,
        start_time: startTime,
        end_time: endTime,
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
      inserts.push(event);
      if (pipelineMissed) needsAutoFix.add(event);
    }

    console.log(
      `[sistic] ${walking ? `Page ${page + 1}` : where}: fetched ${events.length} events (total so far: ${inserts.length})`,
    );
    // With no count, the listing ends at a page that brings nothing new. A short
    // page is no end: an upstream can drop a row or cap the page size.
    if (totalRecords === null && seen.size === seenBefore) break;
    if (walking) page++;
  }

  // 🚨 MAX_PAGES is a hard ceiling on the listing walk, and the loop exits it
  // SILENTLY: the run then reports a plausible `found` and reads like a
  // complete scrape. Measured on production 2026-09-03 — upstream reported
  // total_records 346 while 11 × 30 stopped us at 330, so 16 events were
  // dropped every single run with nothing saying so.
  //
  // Routed through recordStructureWarning (not console) because that is what
  // reaches the digest email — CLAUDE.md: every failure signal goes in the
  // digest, and a truncation that reports success is the same class of problem
  // as the 60-day silent breakage this telemetry was built for.
  //
  // Only when the walk got there: every `break` above leaves `page` short of
  // MAX_PAGES, and a walk that a failed page ended is not helped by a higher
  // cap (#447).
  const reachable = MAX_PAGES * PAGE_SIZE;
  if (page === MAX_PAGES && (totalRecords === null || totalRecords > reachable)) {
    recordStructureWarning({
      source: "sistic",
      selector: "listingPagination",
      detail:
        totalRecords === null
          ? `MAX_PAGES stops the listing walk at ${listedIds.size} events with no total to check ` +
            `against and no page that showed the end — the rest may never be reached. ` +
            `Raise MAX_PAGES.`
          : `MAX_PAGES stops the listing walk at ${reachable} of ${totalRecords} events — ` +
            `${totalRecords - reachable} never reached. Raise MAX_PAGES.`,
      url: API_URL,
      truncation: "budget",
    });
  }

  if (inserts.length === 0) {
    return null;
  }

  // Enrich events that have midnight-UTC times by fetching the detail API
  // #60 — one query per scrape, filtered in SQL.
  //
  // ⚠️ Measured 2026-09-03: on SISTIC this saves ZERO requests today, because
  // the listing API carries no clock time so `needsTimeEnrichment` already
  // selects every event and this gate is a subset of it. Kept because it is
  // the correct mechanism, costs one query, and is what stops the behaviour
  // being expensive for a source whose listing does carry a time. See
  // lib/onsale/on-sale-state.ts for the full measurement and the follow-up.
  const knownOnSaleIds = await loadKnownOnSaleIds("sistic");
  console.log(
    `[sistic] ${knownOnSaleIds.size} events already have a release time — skipping their detail fetch`,
  );

  const detailMap = new Map<string, SisticDetailResponse>();
  const readings = new Map<string, ScheduleResult>();
  await enrichWithDetailTimes(
    inserts,
    aliasMap,
    boundsMap,
    detailMap,
    knownOnSaleIds,
    readings,
    getDetail,
  );

  // After enrichment: detail payloads now exist. Assign rather than spread at
  // construction time — the insert objects were built before any detail was
  // fetched. `prior` is intentionally omitted: upsert.ts owns the no-clobber
  // fallback via its stored-row read, so this pass writes only what THIS run
  // actually observed.
  if (onSaleColumnEnabled()) {
    for (const ev of inserts) {
      Object.assign(ev, mapDetailToTicketFields(detailMap.get(ev.source_id)));
    }
  }

  // The listing's min_price counts accessibility tiers sold only to wheelchair
  // users (dino2026 printed "from $38" over a public S$52). The detail names
  // every tier, so take the floor from the public ones. Raise-only; an event
  // without a detail this run keeps the listing figure.
  for (const ev of inserts) {
    const floor = publicPriceFloor(
      detailMap.get(ev.source_id)?.ticket_pricing,
      ev.price_min ?? null,
      ev.price_max ?? null,
    );
    if (floor != null) {
      ev.price_min = floor;
      continue;
    }
    // Two more cases the listing gets wrong, added after the wheelchair pass
    // (2026-11-06). A listing min that is a promotion price (keichan1126: $70
    // from a concession / duo bundle; regular tiers start at $78), and a
    // listing that omits min_price altogether (comfort1126: null / 68). A
    // listing min_price "0" also parses to null but sets is_free (aaf1126,
    // Under 16s: Free) — that free claim is not this pass's to overrule.
    const detail = detailMap.get(ev.source_id);
    if (ev.price_min == null) {
      if (ev.is_free) continue;
      const missing = floorWhenListingOmitsMin(detail?.ticket_pricing, ev.price_max ?? null);
      if (missing != null) ev.price_min = missing;
    } else {
      const regular = regularFloorOverPromotion(
        detail?.ticket_pricing,
        detail?.promotions?.length ?? 0,
        ev.price_min,
        ev.price_max ?? null,
      );
      if (regular != null) {
        ev.price_min = regular;
        continue;
      }
      // A third pass (2026-11-28): a listing floor that is a group-bundle /
      // seniors / students tier's price (wolf1226 $98 bundle under a S$158
      // ticket; lite_tosca2026 $15 concession under $30).
      const deal = regularFloorOverDealTier(
        detail?.ticket_pricing,
        ev.price_min,
        ev.price_max ?? null,
      );
      if (deal != null) ev.price_min = deal;
    }
  }

  // Fix A — drop events that enrichWithDetailTimes recovered a real
  // start_time for. `needsTimeEnrichment` returns true only for midnight
  // UTC placeholders / suspicious early-morning SGT, so an event still
  // returning true here means enrichment didn't lift a real time.
  // Running applyDateAutoFix on already-enriched rows would risk
  // DeepSeek overwriting the recovered time with a less-accurate guess.
  //
  // A page that gives only a time leaves the row on its placeholder day, so the
  // date is still to be asked (#443). `fetchDetailTime` reads a date from a list
  // or "From …", not from one lone day. The end it gave is on that day too, and
  // the expired filter below would drop the row for it. A row without a date
  // text has nothing to ask and is left as it was.
  for (const event of [...needsAutoFix]) {
    if (event.raw_date_text && !readings.get(event.source_id)?.date) {
      event.end_time = null;
    } else if (!needsTimeEnrichment(event.start_time)) {
      needsAutoFix.delete(event);
    }
  }

  // Generate occurrences for recurring events
  await generateSisticOccurrences(inserts, aliasMap, detailMap, boundsMap, getDetail);
  const storedRecurring = await keepStoredRecurring(
    inserts.filter((ev) => detailMap.get(ev.source_id) === SKIPPED_DETAIL),
  );

  // Filter out expired events (end_time in the past)
  const nowMs = Date.now();
  const validInserts = inserts.filter((e) => {
    if (!e.end_time) return true; // no end → keep
    return new Date(e.end_time).getTime() > nowMs;
  });
  // An expired entry never becomes a new row (f91f0718), but one whose stored
  // row the site still lists as upcoming or ongoing is written, so that row's
  // end_time moves into the past with it (#127). Only when the listing's own
  // end_date agrees: a past end_time we parsed wrong would otherwise take a
  // show still on sale off the site for good. A disagreement keeps the row and
  // goes to the digest.
  const validInsertsSet = new Set(validInserts);
  const expired = inserts.filter((e) => !validInsertsSet.has(e));
  const stillListed = await loadUnendedRowIds(
    "sistic",
    expired.map((e) => e.source_id),
  );
  const corrections: ScraperEvent[] = [];
  for (const e of expired) {
    if (!stillListed.has(e.source_id)) continue;
    const endDate = boundsMap.get(e.source_id)?.endDate;
    if (structuredRunHasEnded(endDate, nowMs)) {
      corrections.push(e);
      continue;
    }
    recordStructureWarning({
      source: "sistic",
      selector: "ended entry end_date check",
      detail:
        `${e.source_id}: parsed end_time ${e.end_time} has passed but the listing's ` +
        `end_date "${endDate ?? ""}" has not — stored row left as it was; check the date parse`,
      url: e.source_url ?? undefined,
    });
  }
  if (expired.length > 0) {
    console.log(
      `[sistic] Filtered out ${expired.length} expired events (${corrections.length} written to correct a stored row the site still lists)`,
    );
  }

  // Fix C — applyDateAutoFix runs AFTER the expired filter so DeepSeek
  // is not invoked on events that get dropped as expired. PR 6c follow-up:
  // events still in needsAutoFix here are the ones where (a) the pipeline
  // declined, (b) parseDateField also bottomed out, (c) enrichWithDetailTimes
  // didn't lift a date and a time, AND (d) they're not expired. applyDateAutoFix
  // is a no-op when raw_date_text is empty so events with no signal at all
  // stay as-is.
  // Bounded parallelism: each event's DeepSeek call is independent, and a
  // `for await` here let one 5-minute timeout stall every remaining event.
  const autoFixTargets = [...needsAutoFix].filter((event) => validInsertsSet.has(event));
  const undated: ScraperEvent[] = [];
  await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, async (event) => {
    const read = readings.get(event.source_id);
    await applyDateAutoFix(event, "sistic");
    if (event.raw_date_text && !read?.date && event.review_status !== "auto_resolved") {
      undated.push(event);
    }
    keepPageTimes(event, read);
  });
  // The placeholder day may start a new row, for review. Over a row the site
  // still lists it would take the show off the site (#443), so none is written
  // when the stored rows cannot be read.
  const undatedIds = undated.map((e) => e.source_id);
  const heldBack =
    undated.length > 0
      ? await loadUnendedRowIds("sistic", undatedIds, undatedIds)
      : new Set<string>();
  for (const e of undated) {
    if (!heldBack.has(e.source_id)) continue;
    recordStructureWarning({
      source: "sistic",
      selector: "listing event_date",
      detail:
        `${e.source_id}: no date could be read from "${e.raw_date_text}" — not written, so a ` +
        "stored row stays as it was; check the date parse",
      url: e.source_url ?? undefined,
    });
  }

  const writable = [...validInserts, ...corrections].filter(
    (ev) => !storedRecurring.unread.has(ev.source_id) && !heldBack.has(ev.source_id),
  );
  return {
    events: writable,
    // Not `validInserts`: an event dropped as expired is still listed.
    listedIds: seen,
    coverage: { read: listedIds.size, total: totalRecords, unit: "records" },
    // Their sessions are in the database, and none is on the event: persisting them
    // would clear `is_recurring`.
    keepSessionsOf: storedRecurring.kept,
    // A correction takes an ended show off the site. It is no event of this run.
    found: validInserts.length,
  };
}
