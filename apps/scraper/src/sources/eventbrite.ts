import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { mapWithConcurrency } from "../lib/fetch/map-with-concurrency.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import {
  matchWholeText,
  parseListedSessions,
  parseMultiSessionNotes,
  parseRecurringSchedule,
} from "../lib/dates/schedule-parser.js";
import {
  DATED,
  DATED_REMARK,
  WEEKLY,
  WEEKLY_REMARK,
  parseOccurrenceText,
  type OccurrenceTextResult,
} from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
  sessionEndIso,
} from "../lib/occurrences/occurrence-generator.js";
import { MONTH_RE, ymdIfReal } from "../lib/dates/date-utils.js";
import { fromSGTWallClock, sgtDate } from "../lib/dates/sgt-time.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { onSaleColumnEnabled } from "../lib/onsale/on-sale-column.js";
import { isSGTMidnight, type OccurrenceInsert, type ScraperEvent } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const SEARCH_URL = "https://www.eventbriteapi.com/v3/destination/search/";
const MEDIA_URL = "https://www.eventbriteapi.com/v3/media";
const EVENT_URL = "https://www.eventbriteapi.com/v3/events";

// Max events to enrich via description API (avoid rate limits)
const MAX_DESC_FETCHES = 20;
/**
 * Confidence the description-enrichment path needs before it applies a
 * DeepSeek answer. Shared by the apply gate, the cache read (a cached answer
 * under it is rejected like a fresh one) and the call-log label (`applyFloor`)
 * — the same three-way agreement sistic's DETAIL_APPLY_CONFIDENCE enforces.
 */
const EVENTBRITE_APPLY_CONFIDENCE = 80;
// Max paid events to enrich via per-event API for price recovery. The
// destination/search response often omits ticket_availability even when
// expand is requested, so we fall back to /v3/events/{id}/?expand=...
const MAX_PRICE_FETCHES = 250;
const PRICE_CONCURRENCY = 5;
const IMAGE_CONCURRENCY = 10;

/**
 * A detail request Eventbrite did not answer: a non-2xx status, or a network
 * error or timeout. `failure` is what the run records (#289). Its url has no
 * `?token=`, which carries the API key, because recorded failures reach the
 * digest email and `scrape_health_snapshots`.
 */
class EventbriteFetchError extends Error {
  constructor(readonly failure: Omit<FetchFailure, "count">) {
    super(`${failure.url}: ${failure.status != null ? `HTTP ${failure.status}` : failure.error}`);
  }
}

/**
 * A detail request answered 2xx with a body that is not JSON or not the shape
 * read from it. The request got through, so this is a structure break, not an
 * access failure: the two need opposite fixes (#289 review).
 */
class EventbriteBodyError extends Error {
  constructor(
    readonly url: string,
    /** The field read from the body, the warning's `selector`. */
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** `err`'s text with the API key scrubbed: undici's message for a url it cannot parse quotes the url, token included. */
function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return API_KEY ? text.replaceAll(API_KEY, "<token>") : text;
}

// The event endpoints have always been asked for JSON. The image endpoint
// keeps politeFetch's default, any type (#364 review).
const ACCEPT_JSON = { headers: { Accept: "application/json" } };

/**
 * GET one detail endpoint and `read` its JSON body. `url` names the request in
 * what is recorded; `requestUrl` is it with the token. Rejects with an
 * EventbriteFetchError when the request fails, and an EventbriteBodyError when
 * the body does not read.
 */
async function fetchDetail<T>(
  url: string,
  requestUrl: string,
  field: string,
  read: (data: any) => T,
  init?: typeof ACCEPT_JSON,
): Promise<T> {
  const fetchFailed = (err: unknown) =>
    new EventbriteFetchError({ source: "eventbrite", url, error: errorText(err) });
  let res: Response;
  try {
    res = await politeFetch(requestUrl, init);
  } catch (err) {
    throw fetchFailed(err);
  }
  if (!res.ok) throw new EventbriteFetchError({ source: "eventbrite", url, status: res.status });
  let data: unknown;
  try {
    data = await res.json();
  } catch (err) {
    // A body that arrived and is not JSON is a SyntaxError. Anything else is
    // the download failing (a timeout, a dropped connection: #364 review), the
    // same network failure as one before the headers.
    if (!(err instanceof SyntaxError)) throw fetchFailed(err);
    throw new EventbriteBodyError(url, field, errorText(err));
  }
  try {
    return read(data);
  } catch (err) {
    throw new EventbriteBodyError(url, field, errorText(err));
  }
}

/** Rejects as `fetchDetail` does. */
export async function fetchImageUrl(imageId: string | number): Promise<string | null> {
  const url = `${MEDIA_URL}/${imageId}/`;
  // Prefer the pre-signed `large` (w=1024) variant. The bare `url` field is
  // the full-resolution original (e.g. 8028×4014, ~6 MB) which blows the
  // image-proxy Photon decoder. imgix signatures cover all params, so we
  // can't downscale `url` ourselves — pick a smaller pre-signed variant.
  return fetchDetail(
    url,
    `${url}?token=${API_KEY}`,
    "image_sizes",
    (data) =>
      data.image_sizes?.large ??
      data.image_sizes?.medium ??
      data.image_sizes?.small ??
      data.url ??
      null,
  );
}

/**
 * Fetch the full plain-text description for an Eventbrite event: null when it
 * has none. Rejects as `fetchDetail` does.
 */
export async function fetchEventbriteDescription(id: string): Promise<string | null> {
  if (!API_KEY) return null;
  const url = `${EVENT_URL}/${id}/`;
  return fetchDetail(
    url,
    `${url}?token=${API_KEY}`,
    "description.text",
    (data) => data.description?.text ?? null,
    ACCEPT_JSON,
  );
}

/**
 * Fetch ticket-level prices for a single Eventbrite event.
 *
 * IMPORTANT: this reads the per-event `/ticket_classes/` endpoint, NOT the
 * `ticket_availability.minimum_ticket_price` field. Why: EB's
 * `minimum_ticket_price` / `maximum_ticket_price` are the **fee-inclusive
 * checkout totals** (cost + EB service fee), regardless of whether the
 * organiser configured `include_fee=false` on the ticket.
 *
 * For example the KOKOMO Beach Club rental event has actual ticket costs
 * of $500–$1200 (what the EB checkout page displays). The
 * `ticket_availability` field reports $524.99–$1258.46 because EB's
 * service fee ($24.99–$58.46) is bundled into those numbers. Reading
 * `ticket_classes[].cost.value` instead gives the user-visible price.
 *
 * Returns null when no usable ticket cost is available; `{0, 0, SGD,
 * true}` when the API explicitly marks the event free. Rejects as
 * `fetchDetail` does.
 */
export async function fetchEventbritePrice(
  id: string,
): Promise<{ min: number; max: number; currency: string; isFree: boolean } | null> {
  if (!API_KEY) return null;
  // The expand stays in the recorded url: it tells this request from the
  // description request for the same event.
  const url = `${EVENT_URL}/${id}/?expand=ticket_classes`;
  // Single event call surfaces both `is_free` (top-level) and the full
  // `ticket_classes` array via expand.
  return fetchDetail(
    url,
    `${url}&token=${API_KEY}`,
    "is_free|ticket_classes",
    (data) => {
      const apiIsFree = data.is_free === true;
      const classes = (data.ticket_classes ?? []) as Array<{
        donation?: boolean;
        hidden?: boolean;
        cost?: { value?: number; currency?: string };
      }>;

      // Filter out donation tickets (free / pay-what-you-want), hidden
      // tickets (admin-only / private), and zero-cost tickets (typically
      // RSVP rows for events with one paid + one free option). For
      // genuinely-free events the entire array is donation/zero-cost and
      // we fall through to the apiIsFree branch below.
      const paid = classes.filter((tc) => !tc.donation && !tc.hidden && (tc.cost?.value ?? 0) > 0);

      if (paid.length === 0) {
        return apiIsFree ? { min: 0, max: 0, currency: "SGD", isFree: true } : null;
      }

      const cents = paid.map((tc) => tc.cost!.value as number);
      const min = Math.min(...cents) / 100;
      const max = Math.max(...cents) / 100;
      const currency = paid[0].cost?.currency ?? "SGD";

      return { min, max, currency, isFree: false };
    },
    ACCEPT_JSON,
  );
}

export function toISOTimestamp(date: string, time: string, timezone?: string): string {
  const tz = timezone && timezone !== "" ? timezone : "Asia/Singapore";
  if (tz === "Asia/Singapore") {
    return new Date(`${date}T${time}:00+08:00`).toISOString();
  }
  const utcGuess = new Date(`${date}T${time}:00Z`);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(utcGuess);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? "00";
  const tzAsIfUtc = Date.UTC(
    Number(get("year")),
    Number(get("month")) - 1,
    Number(get("day")),
    Number(get("hour")) % 24,
    Number(get("minute")),
    Number(get("second")),
  );
  const offsetMs = tzAsIfUtc - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs).toISOString();
}

type SearchLocationFields = {
  timezone?: string;
  is_online_event?: boolean;
  locations?: { type?: string; name?: string }[];
  primary_venue?: { address?: { country?: string | null } | null } | null;
};

/**
 * Whether a /destination/search/ result takes place in Singapore.
 *
 * `q: "Singapore"` is a keyword match, not a location filter, and the result
 * set depends on the caller's egress: from the CI runner a third of each run
 * was overseas — SimpliAxis SAFe trainings in America/Toronto rendered as
 * 9pm–2am SGT rows, plus physical events in Illinois and Johor Bahru.
 *
 * Signals, strongest first (validated on a 4,966-event sweep, 2026-10-02):
 * 1. `locations` country — present on physical events, empty on online ones.
 * 2. `primary_venue.address.country` — covers the physical events whose
 *    `locations` is empty (a Pulau Hantu tour filed under Asia/Jakarta).
 * 3. `timezone` — the only signal an online event carries. A missing timezone
 *    means Singapore, the same default `toISOTimestamp` applies.
 */
export function isSingaporeEvent(eb: SearchLocationFields): boolean {
  const country = eb.locations?.find((l) => l.type === "country")?.name;
  if (country) return country === "Singapore";
  const venueCountry = eb.primary_venue?.address?.country;
  if (venueCountry) return venueCountry === "SG";
  return !eb.timezone || eb.timezone === "Asia/Singapore";
}

/**
 * The same decision for a /v3/events/{id}/?expand=venue response, which has no
 * `locations` — used to retire rows ingested before the search filter existed.
 */
export function isSingaporeEventDetail(detail: {
  online_event?: boolean;
  start?: { timezone?: string };
  venue?: { address?: { country?: string | null } | null } | null;
}): boolean {
  return isSingaporeEvent({
    timezone: detail.start?.timezone,
    is_online_event: detail.online_event,
    primary_venue: detail.venue,
  });
}

function hasLocationSignal(eb: SearchLocationFields): boolean {
  return (eb.locations?.length ?? 0) > 0 || !!eb.primary_venue?.address?.country;
}

function isLocatedInSingapore(eb: SearchLocationFields): boolean {
  return (
    !!eb.locations?.some((l) => l.type === "country" && l.name === "Singapore") ||
    eb.primary_venue?.address?.country === "SG"
  );
}

/**
 * Singapore's Who's On First id — the `country` entry in every Singapore
 * result's `locations`, and the place eventbrite.sg's own Singapore search uses.
 *
 * WHY A PLACE SEARCH. `q: "Singapore"` is a keyword, and /destination/search/
 * geolocates the result set by the caller's IP. From a Singapore IP it returns
 * physical Singapore events; from the CI runner (US egress) it returned online
 * webinars and overseas courses — on 2026-12-01 none of 250 results carried a
 * location and all 53 rows it kept were venue-less online events. `places`
 * is an explicit filter that ignores the IP: a US place id sent from a
 * Singapore IP returns only US events.
 */
export const SINGAPORE_PLACE_ID = "85632605";

/**
 * The two searches, run in this order and merged by event id. The keyword
 * search is kept because the place search returns no online events (0 of 250),
 * while `isSingaporeEvent` deliberately keeps online events in the Singapore
 * timezone (2026-10-02).
 */
const SEARCHES: { name: string; fields: Record<string, unknown> }[] = [
  { name: "place", fields: { places: [SINGAPORE_PLACE_ID] } },
  { name: "keyword", fields: { q: "Singapore" } },
];

// 5, not 3: every run hit 3 × 50 = 150 exactly, and a third of those were
// overseas rows that isSingaporeEvent now drops. The cap is per search.
const MAX_PAGES = 5;

async function searchEventbrite(fields: Record<string, unknown>): Promise<any[]> {
  const out: any[] = [];
  let continuation: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body: Record<string, unknown> = {
      event_search: {
        dates: "current_future",
        page_size: 50,
        ...fields,
        ...(continuation ? { continuation } : {}),
      },
      // Must be in the body — a URL `?expand=` is ignored by this endpoint.
      "expand.destination_event": ["primary_venue"],
    };

    const res = await politeFetch(`${SEARCH_URL}?token=${API_KEY}&expand=ticket_availability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Eventbrite API error: ${res.status}`);

    const data = await res.json();
    const results: any[] = data.events?.results ?? [];
    out.push(...results);
    continuation = data.events?.pagination?.continuation ?? null;
    if (!continuation || results.length === 0) break;
  }
  return out;
}

export function isMidnightUTC(iso: string): boolean {
  return iso.endsWith("T00:00:00.000Z");
}

/** `time` in UTC, or null when it is none ("26:00"). */
function toUtc(time: string | null): string | null {
  return time && !Number.isNaN(Date.parse(time)) ? new Date(time).toISOString() : null;
}

/**
 * Give `event` the start its description names, and the end when it names one.
 *
 * The API lists an event with no clock at 08:00 of its first and its last day.
 * When the start read is on the last day, that 08:00 is no end, so it goes
 * (#551). `end` can be such an 08:00 too: answers cached before #551 carry it.
 */
function applyDescribedTimes(event: ScraperEvent, start: string, end: string | null): void {
  const listedStart = event.start_time;
  const newStart = new Date(start).toISOString();
  const readEnd = toUtc(end);
  const isPlaceholder = (time: string) =>
    time <= newStart &&
    (time === listedStart || (isMidnightUTC(time) && sgtDate(time) === sgtDate(newStart)));
  event.start_time = newStart;
  event.end_time = [readEnd, event.end_time].find((time) => time && !isPlaceholder(time)) ?? null;
}

/**
 * Whether a session that starts at `start` is after the listing's run (#581). The
 * run's last day is the one its last session starts on: when it ends at 2am on
 * Saturday, its last 10pm session is Friday's.
 *
 * 00:00 can also stand for "no time": then the end is before the start, or both
 * are 00:00, and the last day is the one the listing names.
 */
function startsAfterRun(event: ScraperEvent, start: string): boolean {
  const { start_time: first, end_time: last } = event;
  if (!last || last < first) return false;
  const startIso = new Date(start).toISOString();
  const listedWithoutTimes = isSGTMidnight(first) && isSGTMidnight(last);
  const lastDay = listedWithoutTimes ? sgtDate(last) : lastSessionDate(startIso, last);
  return sgtDate(startIso) > lastDay;
}

const CLOCK = String.raw`\d{1,2}(?:[.:]\d{2})?\s*[ap]m`;
const DAY_AND_MONTH = String.raw`\d{1,2}\s*(?:${MONTH_RE})`;
/** "Every Saturday (5 Dec, 12 Dec): 10am - 12pm", as `parseOccurrenceText` reads it. */
const DAY_WITH_DATES = new RegExp(
  String.raw`\b(?:every\s+)?(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:days?)?\s*` +
    String.raw`\(${DAY_AND_MONTH}(?:\s*[,&]\s*${DAY_AND_MONTH})*\)\s*:\s*` +
    String.raw`${CLOCK}(?:\s*(?:to|[-–])\s*${CLOCK})?`,
  "gi",
);

/**
 * What a sentence that says when something is on, or is not, can have in it. Wide on
 * purpose: a sentence taken for a part of the schedule only costs the reading of it.
 */
const SAYS_WHEN = new RegExp(
  [
    String.raw`\d|\p{Script=Han}`,
    "day|week|night|month|year|noon|morning|evening|cancel|christmas|deepavali|raya",
    String.raw`\b(?:mon|tues?|wed|thur?s?|fri|sat|sun)\b`,
    String.raw`\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?)\b`,
    String.raw`\b(?:aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b`,
    String.raw`\b(?:every|each|daily|alternate|until|till|except|break)\b`,
    String.raw`\b(?:exclud|clos(?:e|ing)|no (?:class|lesson|session))`,
  ].join("|"),
  "iu",
);
/** "Every 2nd Friday", "fortnightly", "Sat & PH", "closed on Mondays". */
const NOT_EVERY_WEEK = new RegExp(
  [
    String.raw`month|fortnight|\bbi[\s-]?weekly|\balternate|\bevery (?:other|\w+ weeks)\b`,
    String.raw`\b(?:\d(?:st|nd|rd|th)|first|second|third|fourth|last)\s+(?:mon|tue|wed|thu|fri|sat|sun)`,
    String.raw`\b(?:except|exclud|clos(?:e|ing)|PH\b)`,
  ].join("|"),
  "i",
);

/**
 * The schedule of a description, when all of it can be read. Only then may it become the
 * sessions of a whole run (#612), since a part left out is wrong again every week.
 *
 * Every sentence that can say when, and a heading above one, has to be written in one of
 * these three ways and say nothing else:
 *  1. weekdays with their times, each week: "Fri 7pm - 9pm, Sat & Sun 10am - 12pm"
 *  2. a weekday with its dates: "Every Saturday (5 Dec, 12 Dec): 10am - 12pm"
 *  3. dates with their times, one of them after the run, which ends the series there:
 *     "20 Jun 2026, 10am - 12pm & 11 Jul 2026, 10am - 12pm". Other lists can be the ends of
 *     a course, or a part of it, so they are left to `parseListedSessions` (#266).
 *
 * So "closed on Mondays", "every 1st Saturday", "fortnightly" and "doors open at 9.30am"
 * give null, and so does a title or summary (`about`) that says "monthly". `run`, the first
 * and last day, gives the dates their year.
 */
function readWholeSchedule(
  description: string,
  about: string,
  run: string[],
): OccurrenceTextResult | null {
  const schedule = description
    .split(/\n|(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence, i, all) => {
      const isHeading = !/[.!?]$/.test(sentence) && SAYS_WHEN.test(all[i + 1] ?? "");
      return SAYS_WHEN.test(sentence) || isHeading;
    })
    .join("\n");
  const isAll = (grammar: RegExp, remark: RegExp) =>
    !!matchWholeText(schedule, grammar, remark)?.length;
  const isWeekly = isAll(WEEKLY, WEEKLY_REMARK) && !NOT_EVERY_WEEK.test(`${about}\n${schedule}`);
  const isDayWithDates = isAll(DAY_WITH_DATES, DATED_REMARK);
  if (!isWeekly && !isDayWithDates && !isAll(DATED, DATED_REMARK)) return null;

  const written = run.map((day) => fromSGTWallClock(day).toFormat("d MMM yyyy", { locale: "en" }));
  const read = parseOccurrenceText(schedule, written.join(" - "), "eventbrite");
  if (isWeekly) return read;
  const dates = read?.occurrences?.map(({ date }) => date) ?? [];
  // One date is no series: the event is that session.
  if (dates.length < 2) return null;
  return isDayWithDates || dates.some((date) => date > run[1]) ? read : null;
}

/**
 * `event` with its listing's times in SGT, when the listing gives them in UTC: 04:30 to
 * 05:00 for sessions at 12:30, `clock` (`Simply Meditate`). Read as SGT, such an end is
 * one past midnight, and the run loses its last day.
 */
function inSgt(event: ScraperEvent, clock: string | null | undefined): ScraperEvent {
  const { start_time, end_time } = event;
  const later = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString();
  const [start, end] = [start_time, end_time].map((iso) => extractTimeFromISO(iso) ?? "00:00");
  const isUtc = start < end && end < "08:00" && extractTimeFromISO(later(start_time)) === clock;
  return isUtc ? { ...event, start_time: later(start_time), end_time: later(end_time!) } : event;
}

interface DescribedRun {
  start: string;
  end: string | null;
  sessions: OccurrenceInsert[];
}

/**
 * All sessions of the listing's run, and the times of the event that has them, from a
 * description whose schedule can be read whole. The event starts with the first session
 * still to come. It ends with the last one, as the daily purge deletes a row by its
 * `end_time` (#612). Null when no session is left, or when the listing gives no last day.
 */
function describedRun(event: ScraperEvent, description: string): DescribedRun | null {
  const { start_time: listedStart, end_time: listedEnd } = event;
  if (!listedEnd || listedEnd < listedStart) return null;
  const schedule = readWholeSchedule(
    description,
    `${event.title}\n${event.description ?? ""}`,
    [listedStart, listedEnd].map(sgtDate),
  );
  if (!schedule) return null;

  const run = inSgt(event, schedule.startTime ?? schedule.occurrences?.[0].start_time);
  const [firstDay, lastDay] = [run.start_time, run.end_time!].map(sgtDate);
  const today = sgtDate(new Date().toISOString());
  const startOf = ({ date, start_time }: OccurrenceInsert) =>
    new Date(`${date}T${start_time}:00+08:00`).toISOString();
  const endOf = ({ date, start_time, end_time }: OccurrenceInsert) =>
    end_time ? sessionEndIso(date, start_time!, end_time) : null;

  let sessions = schedule.occurrences;
  if (!sessions) {
    // Without an end in the description it is the listing's, unless that is before the
    // start: an 08:00 that stands for "no time" (#551).
    const listed = {
      date: lastDay,
      start_time: schedule.startTime!,
      end_time: extractTimeFromISO(run.end_time),
    };
    const isEnd = (endOf(listed) ?? "") > startOf(listed);
    const endTime = schedule.endTime ?? (isEnd ? listed.end_time! : undefined);
    sessions = generateOccurrences({ ...schedule, endTime, startDate: today, endDate: lastDay });
  }
  sessions = sessions
    .filter((session) => session.date >= firstDay && !startsAfterRun(run, startOf(session)))
    .sort((a, b) => startOf(a).localeCompare(startOf(b)));

  const next = sessions.find(({ date }) => date >= today);
  if (!next) return null;
  const final = sessions.at(-1)!;
  const end = [endOf(final), run.end_time].find((time) => time && time > startOf(final)) ?? null;
  return { start: startOf(next), end, sessions };
}

export const scrapeEventbrite = defineSource({
  source: "eventbrite",
  listing: "partial",
  collect: collectEventbrite,
});

async function collectEventbrite(): Promise<PartlyCollected> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const rawEvents: { eb: any; insert: ScraperEvent }[] = [];
  let searched = 0;
  let withLocation = 0;
  const dropped: string[] = [];

  const results: any[] = [];
  const seenIds = new Set<string>();
  const perSearch: string[] = [];
  for (const search of SEARCHES) {
    const found = await searchEventbrite(search.fields);
    let added = 0;
    for (const eb of found) {
      if (seenIds.has(String(eb.id))) continue;
      seenIds.add(String(eb.id));
      results.push(eb);
      added++;
    }
    perSearch.push(`${search.name} ${found.length} (${added} new)`);
    if (search.name === "place") {
      const located = found.filter(isLocatedInSingapore).length;
      if (located === 0) {
        console.error(
          `[eventbrite] Singapore place search returned ${found.length} result(s), none located in Singapore`,
        );
        recordStructureWarning({
          source: "eventbrite",
          selector: `event_search.places=${SINGAPORE_PLACE_ID}`,
          detail: `the Singapore place search returned ${found.length} result(s), none located in Singapore — physical events are not being found`,
        });
      }
    }
  }
  console.log(`[eventbrite] Searched: ${perSearch.join(", ")}`);

  for (const eb of results) {
    searched++;
    if (hasLocationSignal(eb)) withLocation++;
    if (!isSingaporeEvent(eb)) {
      dropped.push(`${eb.name ?? eb.id} (${eb.timezone ?? "no tz"})`);
      continue;
    }
    const startTime = toISOTimestamp(eb.start_date ?? "", eb.start_time ?? "00:00", eb.timezone);
    let endTime = eb.end_date
      ? toISOTimestamp(eb.end_date, eb.end_time ?? "00:00", eb.timezone)
      : null;

    // Fix: when API collapses end_date to start_date for multi-day events,
    // try extracting the actual end date from the title (e.g., "22-25 June 2026")
    const MONTH_NAMES: Record<string, string> = {
      jan: "01",
      feb: "02",
      mar: "03",
      apr: "04",
      may: "05",
      jun: "06",
      jul: "07",
      aug: "08",
      sep: "09",
      oct: "10",
      nov: "11",
      dec: "12",
      january: "01",
      february: "02",
      march: "03",
      april: "04",
      june: "06",
      july: "07",
      august: "08",
      september: "09",
      october: "10",
      november: "11",
      december: "12",
    };
    if (eb.end_date && eb.end_date === eb.start_date) {
      const titleRange = (eb.name ?? "").match(
        /(\d{1,2})\s*[-–]\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/,
      );
      if (titleRange) {
        const mm = MONTH_NAMES[titleRange[3].toLowerCase()];
        if (mm) {
          const endDateStr = ymdIfReal(
            Number(titleRange[4]),
            Number(mm) - 1,
            Number(titleRange[2]),
          );
          // A range before the start names something else, such as last year's cohort
          // (#582), and so does a day the month does not have: "Ages 25-35 June 2026" (#611).
          if (endDateStr && endDateStr >= eb.start_date) {
            endTime = toISOTimestamp(endDateStr, eb.end_time ?? "23:59", eb.timezone);
          }
        }
      }
    }

    // Don't try to read price from search API's ticket_availability —
    // those numbers are fee-inclusive (cost + EB service fee). Leave
    // price null and rely on the per-event ticket_classes fetch below
    // for accurate, user-visible cost-only prices. is_free + is_sold_out
    // from search are still trustworthy.
    rawEvents.push({
      eb,
      insert: {
        title: eb.name ?? "Untitled",
        description: eb.summary?.slice(0, 500) ?? null,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(eb.name ?? "", eb.summary ?? "", eb.is_free),
        price_min: null,
        price_max: null,
        is_free: eb.is_free ?? false,
        is_sold_out: eb.ticket_availability?.is_sold_out ?? false,
        // A real upstream answer when present — the web badges "Sold out"
        // only on is_sold_out_known. The search often omits
        // ticket_availability, and the `?? false` above is then a guess.
        ...(onSaleColumnEnabled() && {
          is_sold_out_known: typeof eb.ticket_availability?.is_sold_out === "boolean",
        }),
        ticket_url: `https://www.eventbrite.sg/e/${eb.id}`,
        image_url: eb.image?.url ?? null,
        source: "eventbrite",
        source_id: String(eb.id),
        source_url: `https://www.eventbrite.sg/e/${eb.id}`,
        raw_date_text: `${eb.start_date ?? ""} ${eb.start_time ?? ""}`.trim() || null,
      },
    });
  }

  if (dropped.length > 0) {
    console.log(
      `[eventbrite] Dropped ${dropped.length}/${searched} non-Singapore results, e.g. ${dropped.slice(0, 3).join("; ")}`,
    );
  }
  if (searched > 0 && withLocation === 0) {
    recordStructureWarning({
      source: "eventbrite",
      selector: "locations|primary_venue",
      detail: `none of ${searched} search results carried a location; the Singapore filter fell back to timezone only`,
    });
  }

  // The image, price and description requests of this run, recorded before the
  // upsert as one sweep per kind (#289): a few timeouts among hundreds are
  // network weather, while one endpoint refused on every request has stopped,
  // however many the other two answered (#364 review). The detail fetchers
  // reject only with an EventbriteFetchError, collected for its kind's sweep,
  // or an EventbriteBodyError, a structure warning.
  const sweeps = {
    image: { failed: [] as Array<Omit<FetchFailure, "count">>, requested: 0 },
    price: { failed: [] as Array<Omit<FetchFailure, "count">>, requested: 0 },
    description: { failed: [] as Array<Omit<FetchFailure, "count">>, requested: 0 },
  };
  const recordDetailError = (sweep: (typeof sweeps)["image"], reason: unknown) => {
    if (reason instanceof EventbriteBodyError) {
      recordStructureWarning({
        source: "eventbrite",
        selector: reason.field,
        detail:
          "an Eventbrite API answer (HTTP 200) did not read: not JSON, or not the shape read from it",
        url: reason.url,
        sample: reason.message,
      });
    } else {
      sweep.failed.push((reason as EventbriteFetchError).failure);
    }
  };

  // Batch fetch images for events missing image_url but having image_id
  const needsImage = rawEvents.filter(({ eb, insert }) => !insert.image_url && eb.image_id);
  if (needsImage.length > 0) {
    console.log(`[eventbrite] Fetching ${needsImage.length} images...`);
    // Events can share an image; the sweep judges pages, not requests.
    sweeps.image.requested = new Set(needsImage.map(({ eb }) => eb.image_id)).size;
    const images = await mapWithConcurrency(needsImage, IMAGE_CONCURRENCY, ({ eb }) =>
      fetchImageUrl(eb.image_id),
    );
    images.forEach((image, idx) => {
      if (image instanceof Error) recordDetailError(sweeps.image, image);
      else if (image) needsImage[idx].insert.image_url = image;
    });
  }

  // Per-event price enrichment: search API silently drops ticket_availability
  // even with expand requested, leaving price_min/max null on most paid
  // events. Refetch each paid event with null price via /v3/events/{id}.
  const allNeedsPrice = rawEvents.filter(
    ({ insert }) => !insert.is_free && insert.price_min == null,
  );
  if (allNeedsPrice.length > MAX_PRICE_FETCHES) {
    console.warn(
      `[eventbrite] ${allNeedsPrice.length} paid events need price enrichment but cap is ${MAX_PRICE_FETCHES}; ${allNeedsPrice.length - MAX_PRICE_FETCHES} will be left null`,
    );
  }
  const needsPrice = allNeedsPrice.slice(0, MAX_PRICE_FETCHES);
  if (needsPrice.length > 0) {
    console.log(`[eventbrite] Enriching prices for ${needsPrice.length} paid events...`);
    sweeps.price.requested = needsPrice.length;
    const prices = await mapWithConcurrency(needsPrice, PRICE_CONCURRENCY, ({ eb }) =>
      fetchEventbritePrice(String(eb.id)),
    );
    prices.forEach((price, idx) => {
      const { insert } = needsPrice[idx];
      if (price instanceof Error) {
        recordDetailError(sweeps.price, price);
        // No price was observed, so the row carries no price keys and
        // upsertEvents leaves the stored price alone (it writes only the
        // columns a row carries, #186). A null would clear it.
        delete insert.price_min;
        delete insert.price_max;
      } else if (price?.isFree) {
        // Per-event API canonical answer overrides search-API miss.
        insert.is_free = true;
        insert.price_min = null;
        insert.price_max = null;
      } else if (price) {
        insert.price_min = price.min;
        insert.price_max = price.max;
        insert.currency = price.currency;
      }
    });
  }

  const allEvents = rawEvents.map(({ insert }) => insert);
  /** What `raw_date_text` cannot give: it has the first 120 characters of a description. */
  const listedSessions = new Map<ScraperEvent, OccurrenceTextResult>();

  // ── Description-based enrichment ────────────────────────────────────────────
  // For two types of events that need richer date/time context:
  //   1. Midnight start time — API provided no specific time; description may have it
  //   2. Multi-day span (>2 days) with recurring title keywords — description has
  //      the actual weekly/daily schedule (e.g. "every Tuesday and Friday, 12:30–1pm")
  const RECURRING_PATTERN =
    /every|weekly|tuesday|wednesday|thursday|friday|saturday|sunday|monthly/i;
  const MONTH_IN_TITLE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\b/i;

  const candidates = rawEvents
    .map(({ eb, insert }, idx) => {
      const midnight = isMidnightUTC(insert.start_time);
      const daysDiff = insert.end_time
        ? (new Date(insert.end_time).getTime() - new Date(insert.start_time).getTime()) /
          (86400 * 1000)
        : 0;
      const isMultiDayRecurring =
        daysDiff > 2 &&
        (RECURRING_PATTERN.test(insert.title) ||
          MONTH_IN_TITLE.test(insert.title) ||
          RECURRING_PATTERN.test(insert.description ?? ""));
      if (!midnight && !isMultiDayRecurring) return null;
      return { idx, id: String(eb.id), reason: midnight ? "midnight" : "multi-day" };
    })
    .filter(Boolean) as { idx: number; id: string; reason: string }[];

  try {
    if (candidates.length > 0) {
      console.log(
        `[eventbrite] Fetching descriptions for ${Math.min(candidates.length, MAX_DESC_FETCHES)} events (${candidates.filter((c) => c.reason === "midnight").length} midnight, ${candidates.filter((c) => c.reason === "multi-day").length} multi-day)`,
      );

      // `callDeepSeekWithFailure`, not `callDeepSeek`: the reason there is no
      // answer decides whether it may be remembered (a truncation is a fact about
      // the prompt; a 403 is not).
      const { callDeepSeekWithFailure } = process.env.DEEPSEEK_API_KEY
        ? await import("../lib/deepseek/deepseek.js")
        : { callDeepSeekWithFailure: null };
      const { getCachedDeepSeekDate, putCachedDeepSeekDate } =
        await import("../lib/deepseek/deepseek-cache.js");
      const { answerToCache, classifyCachedDate } =
        await import("../lib/deepseek/deepseek-answer-policy.js");
      const { recordDateCacheHit } = await import("../lib/deepseek/deepseek-stats.js");
      // The digest's date section is fed by this buffer, and NOTHING in this file
      // fed it: `recordDateAutoResolved` had exactly one caller
      // (`lib/autofix/inline-autofix.ts`), which eventbrite does not go through. So every
      // date DeepSeek fixed here was invisible — 2026-09-05 printed
      // "Auto-resolved: 6" (all sportshub) while the call log on the same page
      // showed two eventbrite date calls `resolved`, and the live table holds 29
      // eventbrite rows at review_status = auto_resolved. A report whose count
      // contradicts its own call log on the same page teaches the reader to
      // distrust both.
      const { recordDateAutoResolved, recordDateNeedsReview } =
        await import("../lib/autofix/autofix-buffer.js");

      const toDescribe = candidates.slice(0, MAX_DESC_FETCHES);
      sweeps.description.requested = toDescribe.length;
      for (const { idx, id, reason } of toDescribe) {
        const event = allEvents[idx];
        const fullDesc = await fetchEventbriteDescription(id).catch((err: unknown) => {
          recordDetailError(sweeps.description, err);
          return null;
        });
        if (!fullDesc || fullDesc.trim().length < 20) {
          // PR 6c — description unfetchable now. The 5 AM cron that previously
          // retried via the "occurrence_picked" flag is gone; applyOccurrenceAutoFix
          // (in lib/store/upsert.ts) re-runs DeepSeek inline post-upsert.
          continue;
        }

        // 1. Try schedule parsers first (fast, no API cost)
        let parsedSchedule =
          parseRecurringSchedule(fullDesc, "eventbrite") ??
          parseMultiSessionNotes(fullDesc, undefined, "eventbrite");

        // Where one of them reads something, the dates that the description lists for the
        // whole run take its place: "Sat, 1 Aug" is not every Saturday (#266).
        const { start_date: runStart, end_date: runEnd } = rawEvents[idx].eb;
        if (parsedSchedule && runStart && runEnd && runStart < runEnd) {
          const about = `${event.title}\n${event.description ?? ""}`;
          const listed = parseListedSessions(fullDesc, about, runStart, runEnd);
          if (listed) {
            parsedSchedule = listed.next;
            listedSessions.set(event, { occurrences: listed.sessions });
          }
        }

        if (parsedSchedule?.start) {
          const apiDate = rawEvents[idx].eb.start_date;
          let baseDate = parsedSchedule.date ?? event.start_time.slice(0, 10);
          if (apiDate && baseDate < apiDate) {
            baseDate = apiDate; // Don't go before the series start
          }
          const start = `${baseDate}T${parsedSchedule.start}:00+08:00`;
          const run = describedRun(event, fullDesc);
          if (run) listedSessions.set(event, { occurrences: run.sessions });
          // No session is left, so the event stays as the API gave it, without the
          // excerpt: sessions would be made from that. Dates that the description
          // lists are never after the run, as they end on its last day.
          if (!listedSessions.has(event) && startsAfterRun(event, start)) {
            console.log(
              `[eventbrite] "${event.title.slice(0, 40)}" (${reason}) has no session left: the next is ${start}, its run ends ${event.end_time}`,
            );
            continue;
          }
          if (run) {
            event.start_time = run.start;
            event.end_time = run.end;
          } else {
            applyDescribedTimes(
              event,
              start,
              parsedSchedule.end &&
                sessionEndIso(
                  parsedSchedule.endDate ?? baseDate,
                  parsedSchedule.start,
                  parsedSchedule.end,
                ),
            );
          }
          // Append description excerpt to raw_date_text for audit trail
          const excerpt = fullDesc.slice(0, 120).replace(/\s+/g, " ");
          event.raw_date_text = `${event.raw_date_text ?? ""} | desc: ${excerpt}`.trim();
          console.log(
            `[eventbrite] Parser enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
          );
          continue;
        }

        // 2. Fall back to DeepSeek with full description
        if (!callDeepSeekWithFailure) {
          // PR 6c — DeepSeek not configured. The cron-driven retry path is
          // gone; applyOccurrenceAutoFix in upsertEvents will pick it up
          // post-upsert if/when the key is set.
          continue;
        }
        try {
          const rawText = `${event.title}. Start: ${event.start_time}, End: ${event.end_time ?? "unknown"}. ${fullDesc.slice(0, 800)}`;

          // Cross-cron answer cache. Skip the HTTP call when we already
          // resolved this exact (source, raw_text) on a prior scrape.
          let cached = null;
          try {
            cached = await getCachedDeepSeekDate("eventbrite", rawText);
          } catch (err) {
            console.warn(
              `[eventbrite] deepseek_date_cache read failed:`,
              err instanceof Error ? err.message : String(err),
            );
          }
          // Asked before, and the answer was "this description names no usable
          // time". Skip the call and leave the event as the API gave it — the row
          // exists precisely so that answer stops being re-bought.
          if (classifyCachedDate(cached) === "no-date") {
            recordDateCacheHit("eventbrite");
            console.log(
              `[eventbrite] cache hit (known no-date): "${event.title.slice(0, 40)}" (${reason})`,
            );
            continue;
          }
          if (cached && cached.startTime) {
            recordDateCacheHit("eventbrite");
            // A dated answer under the bar was paid for and rejected once already;
            // the cached copy is rejected the same way, and the event is left as the
            // API gave it — what a fresh one does. Never checked before because no
            // row under 80 had ever been written. The same for one after the run (#581).
            const unused =
              cached.confidence < EVENTBRITE_APPLY_CONFIDENCE
                ? `confidence ${cached.confidence}, below ${EVENTBRITE_APPLY_CONFIDENCE}`
                : startsAfterRun(event, cached.startTime)
                  ? `${cached.startTime} is after the run, which ends ${event.end_time}`
                  : null;
            if (unused) {
              console.log(
                `[eventbrite] cache hit (${unused}): "${event.title.slice(0, 40)}" (${reason})`,
              );
              continue;
            }
            applyDescribedTimes(event, cached.startTime, cached.endTime);
            event.review_status = "auto_resolved";
            const excerpt = fullDesc.slice(0, 120).replace(/\s+/g, " ");
            event.raw_date_text = `${event.raw_date_text ?? ""} | desc: ${excerpt}`.trim();
            console.log(
              `[eventbrite] cache hit: "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
            );
            // Reported like any other resolution. A cache-served fix is still a
            // fix — the six sportshub rows in the 2026-09-05 digest were all
            // cache hits, so this matches the convention already in place.
            recordDateAutoResolved({
              title: event.title,
              source: "eventbrite",
              time: event.start_time,
              ruleSaved: false,
            });
            continue;
          }

          // `applyFloor`: a discarded answer reaches no digest section here, so
          // the call-log label is the only report of it and must use this bar.
          const { response: ds, failure } = await callDeepSeekWithFailure("eventbrite", rawText, {
            title: event.title,
            applyFloor: EVENTBRITE_APPLY_CONFIDENCE,
          });
          let enrichedStart: string | null = null;
          let enrichedEnd: string | null = null;
          const read = ds?.extracted;
          const readStart =
            read?.start_date && read.start_time
              ? `${read.start_date}T${read.start_time}:00+08:00`
              : event.start_time;
          const readEnd =
            read?.end_time && read.end_date ? `${read.end_date}T${read.end_time}:00+08:00` : null;
          const isSure = ds !== null && ds.confidence >= EVENTBRITE_APPLY_CONFIDENCE;
          if (isSure && read?.start_date && !startsAfterRun(event, readStart)) {
            applyDescribedTimes(event, readStart, readEnd);
            event.review_status = "auto_resolved";
            event.deepseek_response = ds as unknown as Record<string, unknown>;
            const excerpt = fullDesc.slice(0, 120).replace(/\s+/g, " ");
            event.raw_date_text = `${event.raw_date_text ?? ""} | desc: ${excerpt}`.trim();
            console.log(
              `[eventbrite] DeepSeek enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
            );

            enrichedStart = event.start_time;
            enrichedEnd = event.end_time ?? null;
            // `ruleSaved: false` is literal, not a placeholder: this path
            // deliberately does no phase-2 rule learning (see the note below).
            recordDateAutoResolved({
              title: event.title,
              source: "eventbrite",
              time: event.start_time,
              ruleSaved: false,
            });

            // NO phase-2 rule learning here — deliberately. This call is not a
            // format-parsing problem, so there is no reusable format to capture:
            //   - candidates are selected for having a midnight / multi-day API
            //     timestamp, i.e. already-known-unreliable;
            //   - `raw_date_text` is "YYYY-MM-DD HH:MM", which date-handler
            //     Layer 0 (`parseISODateTime`) parses BEFORE rules run, so a rule
            //     for that shape is unreachable by construction;
            //   - the signal DeepSeek actually mines is the free-text DESCRIPTION,
            //     which is unique per event.
            // Learning here cost 8-19k tokens per call and produced rules that
            // anchored on the prompt string (title + "Start:" + description) and
            // therefore matched nothing on any later scrape. See
            // tests/lib/inline-rule-learning-text.test.ts.
          } else if (ds && read?.start_date) {
            // PR 6c — DeepSeek returned but confidence too low / missing
            // fields. The cron retry path is gone; applyOccurrenceAutoFix
            // in upsertEvents handles a fresh attempt post-upsert.
            //
            // Not applied, but stored as the answer it was (the bar is applied
            // on the way out of the cache).
            enrichedStart = new Date(readStart).toISOString();
            enrichedEnd = toUtc(readEnd);
            // A sure answer after the run (#581). The call log has it as "resolved",
            // so the digest has to say that it was not used.
            if (isSure) {
              recordDateNeedsReview({
                title: event.title,
                source: "eventbrite",
                rawText: fullDesc,
                confidence: ds.confidence,
              });
            }
          }

          // ONE write for every outcome, `answerToCache` deciding whether there
          // is anything worth keeping. This used to live inside the enrich branch
          // above, so a confident "no usable time in this description" — and a
          // truncation — were re-bought on every scrape forever. 2026-09-05: two
          // such calls, 2,259 tokens, events absent from every digest section.
          //
          // `floor: 0`: this path applies at EVENTBRITE_APPLY_CONFIDENCE, so an
          // answer under it buys nothing, and at the default floor (80) it was
          // never stored either — billed again every scrape. The choice
          // 386a8a8f made for the occurrence backstop and 470d8199 for sistic.
          // The "eventbrite" key cannot meet auto-fix.ts (which applies from 70):
          // this one is title + API times + description, auto-fix's is the bare
          // `raw_date_text`.
          const row = answerToCache({
            response: ds,
            failure,
            startTime: enrichedStart,
            endTime: enrichedEnd,
            floor: 0,
          });
          if (row) {
            try {
              await putCachedDeepSeekDate("eventbrite", rawText, row);
            } catch (err) {
              console.warn(
                `[eventbrite] deepseek_date_cache write failed:`,
                err instanceof Error ? err.message : String(err),
              );
            }
          }
        } catch (err) {
          // Not a network failure or a timeout: `callDeepSeekWithFailure` returns
          // those, and the cache calls catch their own. Whatever throws here is
          // unexpected (a malformed answer's `new Date(...).toISOString()` did,
          // #285), so it is logged, not swallowed.
          console.warn(
            `[eventbrite] DeepSeek enrichment failed for "${event.title.slice(0, 40)}":`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }
  } finally {
    // Here, not after the loop: code in it outside the DeepSeek try can throw,
    // and the image and price failures collected above must still be recorded.
    for (const { failed, requested } of Object.values(sweeps))
      recordSweepFailures(failed, requested);
  }

  // Generate occurrences for recurring events
  for (const event of allEvents) {
    const listed = listedSessions.get(event);
    if (
      listed ||
      shouldGenerateOccurrences({
        source: event.source,
        start_time: event.start_time,
        end_time: event.end_time,
        raw_date_text: event.raw_date_text,
      })
    ) {
      const scheduleText = event.raw_date_text ?? "";
      event.is_recurring = true;
      event.recurrence_pattern = scheduleText;

      const parsed = listed ?? parseOccurrenceText(scheduleText, scheduleText, "eventbrite");
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? sgtDate(event.start_time);
        const endDate =
          parsed.endDate ??
          (event.end_time ? lastSessionDate(event.start_time, event.end_time) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
          slots: parsed.slots,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  return { events: allEvents };
}
