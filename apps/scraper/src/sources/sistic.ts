import { readErrorMessage } from "@sg-today/supabase-client";
import {
  applyDetailSchedule,
  applyPageRun,
  detailDeepSeekText,
  detailOccurrences,
  endByShows,
  isDatedByShows,
  hasShowsOfOneDay,
  keepPageTimes,
  mapDetailToTicketFields,
  type PageRun,
  pageRun,
  parseDetailScheduleLocal,
  parseDetailTimeOnly,
  sisticNeedsDetailTime,
  type SisticDetailResponse,
  textLines,
} from "../lib/handlers/sistic-detail.js";
import {
  contradictsStructuredStartYear,
  isWithinStructuredRun,
  listedRun,
  sisticListingTimes,
  sisticListingToEvent,
  structuredRunHasEnded,
  type RunBounds,
  type SisticEvent,
} from "../lib/handlers/sistic-listing.js";
import { keepStopsInSingapore, placeOf } from "../lib/handlers/sistic-place.js";
import { spellSchedule } from "../lib/handlers/sistic-spelling.js";
import { isFreeByPage, sisticDetailPriceFloor } from "../lib/handlers/sistic-price.js";
import {
  fetchJsonRecorded,
  fetchRecorded,
  type RecordFailure,
} from "../lib/fetch/fetch-recorded.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { recordAnswerCacheFailure } from "../lib/deepseek/answer-cache-failure.js";
import { endDayFor, type ScheduleResult } from "../lib/dates/schedule-parser.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { byTime } from "../lib/occurrences/occurrence-text-parser.js";
import { reportBudgetCap } from "../lib/health/budget-cap.js";
import { recordSweepFailures, type FetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { fromISO, SGT, sgtDate } from "../lib/dates/sgt-time.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { loadKnownOnSaleIds } from "../lib/onsale/on-sale-state.js";
import type { ListingCoverage } from "../lib/store/abandoned-rows.js";
import { ID_CHUNK, loadStoredRowIds, loadUnendedRowIds } from "../lib/store/ended-rows.js";
import { supabase } from "../lib/store/supabase.js";
import {
  eventEndMs,
  formatSgtIso,
  type OccurrenceInsert,
  type ScraperEvent,
} from "@sg-today/types";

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

interface SisticResponse {
  /** Declared a number; read through `usableTotal`, never trusted. */
  total_records?: unknown;
  data?: SisticEvent[] | null;
}

/**
 * How many events the listing holds, or null when page 1 does not say: the
 * field is missing, is not a number, or is below the rows page 1 itself has.
 * Read as 0, a missing count ended the walk after 30 of 346 events (#446).
 */
function usableTotal(raw: unknown, rowsOnPage: number): number | null {
  return typeof raw === "number" && raw >= rowsOnPage ? raw : null;
}

/** One event of the listing, and what this run has read of it so far. */
export interface SisticRow {
  event: ScraperEvent;
  /** The run by the listing, or for a tour that of its stops in Singapore. */
  bounds: RunBounds;
  /** The tag of the listing: "Japan". */
  tag?: string | null;
  /** It is not for the site: it is abroad, or on a day in Singapore that cannot be read (#872). */
  leftOut?: boolean;
  /** The run by its page, when that is another one. */
  run?: PageRun | null;
  /**
   * The listing names no day that can be read. DeepSeek is asked for one, unless the
   * detail page has it.
   */
  needsAutoFix: boolean;
  /** The detail page, once it was asked for and answered. */
  detail?: SisticDetailResponse;
  /** The detail page was asked for and not read, or for a festival that of one of its shows. */
  unread?: boolean;
  /** MAX_DETAIL_FETCHES left its detail page out, so no later step asks for it. */
  overBudget?: boolean;
  /**
   * What the detail page gave for its times (#443). Only this says whether the date of
   * the row was read: a time on a placeholder day looks real.
   */
  reading?: ScheduleResult;
}

/**
 * Fetch one SISTIC detail payload (#60).
 *
 * Extracted so both `fetchDetailTime` (schedule) and
 * `generateSisticOccurrences` (event_date_notes) share ONE code path; the
 * occurrence pass only calls it for an event the schedule pass did not fetch
 * (#93). It returns the RAW payload, which `on_sale_date` / `soldout_status` need:
 * `fetchDetailTime` keeps it on the row.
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

/** The detail page of a row, with its schedule in a form that the parsers read. */
async function pageOf(
  { event: { source_id }, bounds }: SisticRow,
  getDetail: GetDetail,
): Promise<SisticDetailResponse | null> {
  const detail = await getDetail(source_id);
  return detail && spellSchedule(source_id, detail, listedRun(bounds));
}

/** Ask for the detail page of a row, and keep it on the row. */
async function askForPage(row: SisticRow, getDetail: GetDetail): Promise<void> {
  row.detail = (await pageOf(row, getDetail)) ?? undefined;
  row.unread = !row.detail;
}

/**
 * Return the time(s) that the detail page of a row gives. It is asked for when the row has none.
 * For multi-session events, returns the next upcoming session.
 *
 * Strategy:
 *  1. `parseDetailScheduleLocal` — the sessions in the notes, or (1b) the days in event_date
 *  2. `askDetailDeepSeek` — complex schedules that step 1 can't parse (full date+time)
 *  3. `parseDetailTimeOnly` — a time and no date, from event_date or (4) from the notes
 */
export async function fetchDetailTime(
  row: SisticRow,
  getDetail: GetDetail = fetchDetail,
): Promise<ScheduleResult | null> {
  try {
    if (!row.detail) await askForPage(row, getDetail);
    const { detail } = row;
    if (!detail) return null;
    row.run = pageRun(row.event, detail, row.bounds);
    if (row.run) applyPageRun(row.event, row.run);
    const bounds = row.run?.bounds ?? row.bounds;

    const read = parseDetailScheduleLocal(detail, bounds);
    // An attraction starts on the day it opened, and not with the next day that it is open.
    if (read) return row.run?.kind === "since" ? { ...read, date: null } : read;
    const question = process.env.DEEPSEEK_API_KEY ? detailDeepSeekText(detail) : null;
    const answer = question ? await askDetailDeepSeek(row.event.source_id, question, bounds) : null;
    return answer ?? parseDetailTimeOnly(detail);
  } catch {
    // swallow errors for individual detail fetches
  }
  return null;
}

/**
 * With more shows than this that do not say that they are in Singapore, it is SISTIC that has
 * changed how it says so. It had 7 on 2026-12-25, and 17 in all of the eight months before. A page
 * that was not read adds none: without it only the id and the tag count, and they do with it too.
 */
const MOST_ABROAD = 15;

/**
 * Mark the shows that are not in Singapore, and keep of a tour its stops in Singapore (#872). The
 * digest names each show that is left out or cannot be placed. All rows are judged before one is
 * changed: if SISTIC gave Singapore another id, nearly every show would leave the site, and the run
 * would look fine.
 */
function keepSingapore(rows: readonly SisticRow[]): void {
  const judged = rows.map((row) => ({
    row,
    place: placeOf(row.event, row.tag, row.detail?.venue_name),
  }));
  const odd = judged.filter(({ place }) => place.is !== "singapore" || place.unclear.length > 0);
  if (odd.length > MOST_ABROAD) {
    const detail =
      `${odd.length} of ${rows.length} shows do not say that they are in Singapore, more than ` +
      `${MOST_ABROAD}, so SISTIC has probably changed its country ids or tags — every show is ` +
      "written as SISTIC lists it, also those abroad";
    console.error(`[sistic] ${detail}`);
    const seen = odd.map(({ row }) => `${row.detail?.venue_name?.country} ${row.tag ?? ""}`.trim());
    recordStructureWarning({
      source: "sistic",
      selector: "venue_name.country",
      detail,
      url: DETAIL_API_URL,
      sample: `countries and tags: ${[...new Set(seen)].join(", ")}`,
    });
    return;
  }
  for (const { row, place } of odd) {
    const { event, tag, detail } = row;
    const { source_id: subject, title, description } = event;
    const about = { source: "sistic", subject, url: event.source_url ?? undefined };
    row.leftOut = place.is !== "singapore" && place.stops.length === 0;
    if (place.is === "abroad") {
      recordStructureWarning({
        ...about,
        selector: "shows outside Singapore",
        detail: `${subject} is outside Singapore, so it is not on the site`,
        sample: `${title} (${[description, tag].filter(Boolean).join(", ")})`,
        kind: "overseas",
      });
    } else if (place.unclear.length > 0) {
      recordStructureWarning({
        ...about,
        selector: "shows that cannot be placed",
        detail:
          `${subject} has a stop whose place or day is not clear, so ` +
          (row.leftOut ? "it is not on the site" : "check what the site has of it"),
        sample: place.unclear.join("; "),
        kind: "unwritten",
      });
    }
    if (detail && place.stops.length > 0) {
      Object.assign(row, keepStopsInSingapore(event, detail, place.stops), { needsAutoFix: false });
    }
  }
}

/**
 * DeepSeek's date and times for the question of `detailDeepSeekText`, from the cache or
 * from a call. Null when it has none that can be applied.
 */
async function askDetailDeepSeek(
  alias: string,
  contextText: string,
  bounds: RunBounds,
): Promise<ScheduleResult | null> {
  // Failure-aware entry point: only the reason tells us whether a
  // no-answer is worth remembering.
  const { callDeepSeekWithFailure } = await import("../lib/deepseek/deepseek.js");
  const { getCachedDeepSeekDate, putCachedDeepSeekDate } =
    await import("../lib/deepseek/deepseek-cache.js");
  const { answerToCache, classifyCachedDate } =
    await import("../lib/deepseek/deepseek-answer-policy.js");
  const { recordDateCacheHit } = await import("../lib/deepseek/deepseek-stats.js");

  // The date range in the question is rendered without the start year ("Thu,
  // 05 Mar - Fri, 26 Mar 2027" for a run from 5 Mar 2026), and the model
  // back-fills it from the end exactly as the Layer 1 rule did —
  // `lite_batiktotebag03` holds a confidence-95 2027-03-05 for that reason.
  // Such a date is masked like an out-of-bounds recurring one in
  // `parseDetailScheduleLocal`: the times stand, the caller keeps its own
  // date. Steps 1 and 1b are not masked — step 1 reads the notes, and its
  // next session can land on start_date's day a year on for real
  // (`lite_coolcats12`, 2026-12-04).
  const unlessBackfilled = (r: ScheduleResult): ScheduleResult =>
    contradictsStructuredStartYear(r.date, bounds.startDate)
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
    recordAnswerCacheFailure("sistic", "date", "read", err);
  }
  // Asked before; the answer was that this prose carries no clock time.
  // SKIP THE CALL ONLY: the caller still runs `parseDetailTimeOnly`.
  //
  // Its `parseTimeRange` / `parseTimeToHHMM` over `event_date` and
  // `event_date_notes` cost nothing and know nothing about DeepSeek. A fresh
  // negative answer falls through to them, so a CACHED negative has to fall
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
      recordAnswerCacheFailure("sistic", "date", "write", err);
    }
  };
  if (dsResult && dsResult.confidence >= DETAIL_APPLY_CONFIDENCE && dsResult.extracted.start_date) {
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
  return null;
}

/**
 * Patch the start_time of events that have no real time or a suspicious
 * early-morning time by fetching the SISTIC detail API.
 * At most DETAIL_CONCURRENCY requests are open at once.
 *
 * @param knownOnSaleIds source_ids whose release time is already stored, from
 *   `loadKnownOnSaleIds` (#60). A row that is not in it is fetched for its release
 *   time. Without it only the rows that need a time are fetched.
 */
export async function enrichWithDetailTimes(
  rows: readonly SisticRow[],
  knownOnSaleIds?: ReadonlySet<string>,
  getDetail: GetDetail = fetchDetail,
): Promise<void> {
  // Collect events that need time enrichment (midnight or suspicious
  // early-morning SGT) or whose release time we have never captured (#60).
  const candidates: SisticRow[] = [];
  let skippedForBudget = 0;
  // Split so the log distinguishes the two triggers: this count IS the number
  // of detail requests, and it is the only signal that proves the incremental
  // gate works in production (run twice, the on-sale half should collapse).
  let forTime = 0;
  let forOnSale = 0;
  for (const row of rows) {
    const needsTime = sisticNeedsDetailTime(row.event.start_time);
    const needsOnSale = knownOnSaleIds != null && !knownOnSaleIds.has(row.event.source_id);
    if (!needsTime && !needsOnSale) continue;
    // Asked only of rows that want a fetch: a row past the cap that needs none
    // lost nothing, so it is not a skipped event (#341).
    if (candidates.length >= MAX_DETAIL_FETCHES) {
      skippedForBudget += 1;
      row.overBudget = true;
      continue;
    }
    candidates.push(row);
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
    reportBudgetCap({
      source: "sistic",
      selector: "detailFetchBudget",
      detail:
        `detail budget exhausted at ${MAX_DETAIL_FETCHES} — ` +
        `${skippedForBudget} events skipped this run`,
      url: DETAIL_API_URL,
    });
  }

  console.log(
    `[sistic] Fetching ${candidates.length} event details ` +
      `(${forTime} need a start time, ${forOnSale} need a release time)`,
  );

  await eachRow(candidates, (row) => askForPage(row, getDetail));
  // Once more for an event of several days: without its page it is not written.
  const again = candidates.filter((row) => row.unread && shouldHaveSessions(row));
  await eachRow(again, (row) => askForPage(row, getDetail));
  // Before a time is read, because that of a tour can be of another city.
  keepSingapore(rows);

  const toRead = candidates.filter((row) => row.detail && !row.leftOut);
  await eachRow(toRead, async (row) => {
    const reading = await fetchDetailTime(row);
    const { event } = row;
    if (!reading?.start) return;
    row.reading = reading;

    applyDetailSchedule(event, reading, Date.now());
    const dateInfo = reading.date ? ` [session: ${reading.date}]` : "";
    const endInfo = reading.end ? ` (end: ${reading.end})` : "";
    console.log(
      `[sistic] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}${endInfo}${dateInfo}`,
    );
  });
}

/** A failed request is a null. What is thrown is a bug in here, and fails the run. */
async function eachRow(
  rows: readonly SisticRow[],
  step: (row: SisticRow) => Promise<void>,
): Promise<void> {
  const results = await mapWithConcurrency(rows, DETAIL_CONCURRENCY, step);
  const thrown = results.find((result) => result instanceof Error);
  if (thrown) throw thrown;
}

/**
 * Whether a row gets sessions. Its start moves on with the shows, and its end can be that of the
 * last one. So the 14 days of the rule are counted on the run of the listing too: else a show on
 * Saturdays was on every day of the last two weeks (#788).
 */
function shouldHaveSessions({ event, bounds, run, detail }: SisticRow): boolean {
  if (run || shouldGenerateOccurrences(event)) return true;
  if (detail && hasShowsOfOneDay(detail, bounds)) return true;
  const { startDate, endDate } = listedRun(bounds);
  if (!startDate || !endDate) return false;
  return shouldGenerateOccurrences({
    start_time: `${startDate}T00:00:00+08:00`,
    end_time: `${endDate}T23:59:00+08:00`,
  });
}

/**
 * For each recurring SISTIC event, generate occurrences from its detail page.
 * Sets `is_recurring`, `recurrence_pattern`, and `_pendingOccurrences` on
 * matching events.
 *
 * A row whose detail page nobody asked for asks for it here: without the
 * `event_date_notes` a recurring event goes to the DB as non-recurring until the
 * next scrape.
 */
export async function generateSisticOccurrences(
  rows: readonly SisticRow[],
  getDetail: GetDetail = fetchDetail,
): Promise<void> {
  for (const row of rows) {
    const ev = row.event;

    if (!shouldHaveSessions(row)) continue;

    // `getDetail` records and returns null on any failure, so nothing throws.
    const isAsked = row.unread || row.overBudget;
    const detail = row.detail ?? (isAsked ? null : await pageOf(row, getDetail));
    const occurrences = detailOccurrences(ev, detail, row.bounds, row.run);

    setSessions(row, occurrences ?? []);
  }
  for (const row of rows) {
    const shows = showsOfFestival(row, rows);
    row.unread ||= shows.some((show) => show.unread);
    setSessions(row, sessionsOf(shows));
  }
}

/**
 * Only flip is_recurring when there is at least one session: a recurring event without any is
 * nowhere on the site (the occurrence_empty bug).
 */
function setSessions({ event, run, detail }: SisticRow, occurrences: OccurrenceInsert[]): void {
  if (occurrences.length === 0) return;
  event.is_recurring = true;
  event.recurrence_pattern = event.raw_date_text ?? null;
  event._pendingOccurrences = occurrences;
  // The time that `fetchDetailTime` read is that of the next weekday with a show, and the run can
  // begin on another one: MJ opens on a Sunday, at 1.30pm and not at 8pm.
  const today = sgtDate(new Date().toISOString());
  const startDay = sgtDate(event.start_time);
  const shows = [...occurrences].sort(byTime);
  const next = shows.find(({ date }) => date >= today);
  // Or no show is on that day: the line-up of the page has none (#899), the listing has the day of the
  // sale, and the page has its shows as its date (#868), or the run began on another weekday, and the
  // hour of a show stands on that day.
  const isStaleStart = startDay < today && !sisticNeedsDetailTime(event.start_time);
  const isOffDay =
    !shows.some(({ date }) => date === startDay) &&
    (isStaleStart || shows[0].date < startDay || isDatedByShows(detail));
  const startsNext = run
    ? run.kind !== "since"
    : next?.start_time && (next.date === startDay || isOffDay);
  if (next && startsNext) event.start_time = formatSgtIso(next.date, next.start_time ?? null);
  event.end_time = endByShows(event, shows, detail);
  if (run?.kind === "ahead") event.end_time = null; // no field has the last day
}

/**
 * The shows of a festival that have a row too, and none for any other row (#849).
 *
 * The page of kidsfest0227 has each show as a heading above its weekdays, and does not say on
 * which weekends it is. kidsfest0227a to kidsfest0227e are these shows, and their pages do.
 */
function showsOfFestival({ event, detail }: SisticRow, rows: readonly SisticRow[]): SisticRow[] {
  const headings = textLines(detail?.event_date_notes ?? "").map((line) => line.toLowerCase());
  return rows.filter(
    ({ event: { source_id, title } }) =>
      /^[a-z]$/.test(source_id.slice(event.source_id.length)) &&
      source_id.startsWith(event.source_id) &&
      headings.includes(title.toLowerCase()),
  );
}

/** The sessions of the shows together, or none when one of the shows has none. */
function sessionsOf(shows: readonly SisticRow[]): OccurrenceInsert[] {
  const sessions = shows.map((show) => show.event._pendingOccurrences ?? []);
  if (sessions.some((its) => its.length === 0)) return [];
  const isFirst = (its: OccurrenceInsert, i: number, all: OccurrenceInsert[]) =>
    i === 0 || byTime(all[i - 1], its) !== 0;
  return sessions.flat().sort(byTime).filter(isFirst);
}

/**
 * Mark the events whose detail page was past the cap as recurring where their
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
          "stored recurring flags not read, so some events whose detail page was not read " +
          "were not written this run; a stored one keeps its row",
        sample: readErrorMessage(error, status),
        kind: "database",
      });
      for (const id of ids) unread.add(id);
      continue;
    }
    for (const row of data ?? []) kept.add(row.source_id);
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
    // A page that failed can be asked for a second time.
    const answered = new Set<string>();
    const gone = new Set<string>();
    const failed: Array<Omit<FetchFailure, "count">> = [];
    const getDetail: GetDetail = async (alias) => {
      asked.add(alias);
      const detail = await fetchDetail(alias, (failure) => {
        failed.push(failure);
        if (failure.status === 404) gone.add(alias);
      });
      if (detail || gone.has(alias)) answered.add(alias);
      return detail;
    };
    try {
      return await collectSistic(getDetail, gone);
    } finally {
      recordSweepFailures(failed, asked.size, { fewEscalate: true, answered: answered.size });
    }
  },
});

/** Walk the pages of the listing, and make a row of each event it names. */
async function listSistic(): Promise<{
  rows: SisticRow[];
  /** The ids of the rows with a title. `coverage` counts the other rows too. */
  listedIds: Set<string>;
  coverage: ListingCoverage;
}> {
  const rows: SisticRow[] = [];
  const seen = new Set<string>();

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

    const events = data.data ?? [];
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
      const times = sisticListingTimes(ev, title, fromPipeline, Date.now());
      rows.push({
        event: sisticListingToEvent(ev, sourceId, title, times),
        bounds: { startDate: ev.start_date, endDate: ev.end_date },
        tag: ev.tag_name,
        needsAutoFix: times.missed,
      });
    }

    console.log(
      `[sistic] ${walking ? `Page ${page + 1}` : where}: fetched ${events.length} events (total so far: ${rows.length})`,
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
  // Only when the walk got there: every `break` above leaves `page` short of
  // MAX_PAGES, and a walk that a failed page ended is not helped by a higher
  // cap (#447).
  const reachable = MAX_PAGES * PAGE_SIZE;
  if (page === MAX_PAGES && (totalRecords === null || totalRecords > reachable)) {
    reportBudgetCap({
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
    });
  }

  return {
    rows,
    listedIds: seen,
    coverage: { read: listedIds.size, total: totalRecords, unit: "records" },
  };
}

/** @param gone the events that have no detail page any more, once it was asked for. */
async function collectSistic(
  getDetail: GetDetail,
  gone: ReadonlySet<string>,
): Promise<Collected | null> {
  const { rows: listed, listedIds, coverage } = await listSistic();
  if (listed.length === 0) {
    return null;
  }

  // Enrich events that have midnight-UTC times by fetching the detail API
  // #60 — one query per scrape, filtered in SQL.
  //
  // ⚠️ Measured 2026-09-03: on SISTIC this saves ZERO requests today, because
  // the listing API carries no clock time so `sisticNeedsDetailTime` already
  // selects every event and this gate is a subset of it. Kept because it is
  // the correct mechanism, costs one query, and is what stops the behaviour
  // being expensive for a source whose listing does carry a time. See
  // lib/onsale/on-sale-state.ts for the full measurement and the follow-up.
  const knownOnSaleIds = await loadKnownOnSaleIds("sistic");
  console.log(
    `[sistic] ${knownOnSaleIds.size} events already have a release time — skipping their detail fetch`,
  );

  await enrichWithDetailTimes(listed, knownOnSaleIds, getDetail);
  const rows = listed.filter((row) => !row.leftOut);

  // After enrichment: detail payloads now exist. Assign rather than spread at
  // construction time — the insert objects were built before any detail was
  // fetched. `prior` is intentionally omitted: upsert.ts owns the no-clobber
  // fallback via its stored-row read, so this pass writes only what THIS run
  // actually observed.
  for (const { event, detail } of rows) {
    Object.assign(event, mapDetailToTicketFields(detail));
  }

  for (const { event, detail } of rows) {
    const floor = sisticDetailPriceFloor(event, detail);
    if (floor != null) {
      event.price_min = floor;
      // It is above the highest price of a listing that leaves the charges out.
      if (event.price_max) event.price_max = Math.max(event.price_max, floor);
    }
    if (isFreeByPage(event, detail)) event.is_free = true;
  }

  // Fix A — drop events that enrichWithDetailTimes recovered a real
  // start_time for. `sisticNeedsDetailTime` returns true only for midnight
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
  for (const row of rows) {
    if (!row.needsAutoFix) continue;
    if (row.event.raw_date_text && !row.reading?.date) {
      row.event.end_time = null;
    } else if (!sisticNeedsDetailTime(row.event.start_time)) {
      row.needsAutoFix = false;
    }
  }

  // Generate occurrences for recurring events
  await generateSisticOccurrences(rows, getDetail);
  const storedRecurring = await keepStoredRecurring(
    rows.filter((row) => row.overBudget).map((row) => row.event),
  );

  // Filter out expired events (end_time in the past). A run is written on its last
  // day too: its end is stored as that day's midnight (#182).
  const nowMs = Date.now();
  const isLive = ({ event }: SisticRow) => !event.end_time || eventEndMs(event) > nowMs;
  const live = rows.filter(isLive);
  const expired = rows.filter((row) => !isLive(row));
  // An expired entry never becomes a new row (f91f0718), but one whose stored
  // row the site still lists as upcoming or ongoing is written, so that row's
  // end_time moves into the past with it (#127). Only when the listing's own
  // end_date agrees: a past end_time we parsed wrong would otherwise take a
  // show still on sale off the site for good. A disagreement keeps the row and
  // goes to the digest. So does a page that was not read: only it can say that the
  // run was extended (#844). That the page is gone is an answer, but only here: while the
  // listing still has the event, it says nothing of its days.
  const stillListed = await loadUnendedRowIds(
    "sistic",
    expired.map((row) => row.event.source_id),
  );
  const corrections: SisticRow[] = [];
  for (const row of expired) {
    const e = row.event;
    if (!stillListed.has(e.source_id)) continue;
    const { endDate } = row.bounds;
    const hasEnded = structuredRunHasEnded(endDate, nowMs);
    if (hasEnded && (row.detail || gone.has(e.source_id))) {
      corrections.push(row);
      continue;
    }
    recordStructureWarning({
      source: "sistic",
      selector: "ended entry end_date check",
      detail: hasEnded
        ? `${e.source_id}: the listing's end_date "${endDate ?? ""}" has passed, and its page, ` +
          "which can say that the run goes on, was not read — stored row left as it was"
        : `${e.source_id}: parsed end_time ${e.end_time} has passed but the listing's ` +
          `end_date "${endDate ?? ""}" has not — stored row left as it was; check the date parse`,
      url: e.source_url ?? undefined,
      ...(hasEnded && { kind: "unwritten" }),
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
  const autoFixTargets = live.filter((row) => row.needsAutoFix);
  const undated: ScraperEvent[] = [];
  await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, async ({ event, reading }) => {
    await applyDateAutoFix(event, "sistic");
    if (event.raw_date_text && !reading?.date && event.review_status !== "auto_resolved") {
      undated.push(event);
    }
    keepPageTimes(event, reading);
  });
  // The placeholder day may start a new row, for review. Over a row the site
  // still lists it would take the show off the site (#443), so none is written
  // when the stored rows cannot be read. A row the operator confirmed keeps its time,
  // and is written for its price and tickets.
  const undatedIds = undated.map((e) => e.source_id);
  const heldBack =
    undated.length > 0
      ? await loadUnendedRowIds("sistic", undatedIds, undatedIds, { exceptConfirmed: true })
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

  // The listing alone has no time and no shows, and for some events another day or end than the
  // page (#849). So it starts a new row, and moves none that is stored. One that is over is left
  // too: it can be on the day of the listing again, and would stay there.
  const unreadIds = live.filter((row) => row.unread).map((row) => row.event.source_id);
  const left = [...(await loadStoredRowIds("sistic", unreadIds))];
  if (left.length > 0) {
    recordStructureWarning({
      source: "sistic",
      selector: "detail page not read",
      detail:
        `${left.length} ${left.length === 1 ? "event was" : "events were"} not written, because ` +
        "the detail page was not read — the stored row stays as it was",
      sample: left.slice(0, 10).join(", "),
      kind: "unwritten",
    });
  }

  const unwritten = new Set([...storedRecurring.unread, ...heldBack, ...left]);
  const writable = [...live, ...corrections]
    .map((row) => row.event)
    .filter((ev) => !unwritten.has(ev.source_id));
  return {
    events: writable,
    // Not the ids of `live`: an event dropped as expired is still listed.
    listedIds,
    leftOut: new Set(listed.filter((row) => row.leftOut).map((row) => row.event.source_id)),
    coverage,
    // Their sessions are in the database, and none is on the event: persisting them
    // would clear `is_recurring`.
    keepSessionsOf: storedRecurring.kept,
    // A correction takes an ended show off the site. It is no event of this run.
    found: live.length,
  };
}
