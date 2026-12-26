/**
 * National Gallery Singapore scraper — sitemap + JSON-LD pipeline.
 *
 * Replaces the previous /content/nationalgallerysg/.../listing.ngs.json scraper
 * which hit a robots.txt-disallowed path. The new pipeline:
 *
 *   1. Fetch sitemap.xml (publicly advertised in NatGallery's robots.txt)
 *   2. Filter to /sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html
 *      and a festival's programmes, and drop the pages whose stored event is over
 *   3. For each URL left, fetch the public HTML detail page and parse the
 *      schema.org Event JSON-LD block
 *   4. Map the structured fields directly to EventInsert
 *
 * See docs/legal-compliance-audit.md for context.
 */

import { politeFetch } from "../lib/fetch/fetch.js";
import { type Fetched, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { hasEndedPastGrace } from "../lib/store/ended-grace.js";
import { loadEndedRowIds } from "../lib/store/ended-rows.js";
import {
  parseSitemapXml,
  filterNatGalleryEventUrls,
  isNatGalleryProgrammeUrl,
} from "../lib/fetch/sitemap-parser.js";
import { extractEventJsonLd, type JsonLdEvent } from "../lib/jsonld/jsonld-extractor.js";
import { looksLikePlaceholderInstant } from "../lib/jsonld/jsonld-event-safe.js";
import {
  extractProgrammeTimes,
  extractWhenBlock,
  readProgrammeSessions,
  whenLineEndsOn,
} from "../lib/handlers/natgallery-when.js";
import { extractTicketBlock, parseTicketPrice } from "../lib/handlers/natgallery-ticket.js";
import { namesForeignPlace } from "../lib/handlers/foreign-places.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import { generateOccurrences, sessionEndIso } from "../lib/occurrences/occurrence-generator.js";
import { DateTime } from "luxon";
import { dayDiff, SGT, sgtDate } from "../lib/dates/sgt-time.js";
import { isSGTMidnight, sgtParts } from "@sg-today/types";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.nationalgallery.sg";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const FETCH_CONCURRENCY = 5;
const REQUEST_TIMEOUT_MS = 15_000;
/** How long to leave the site alone after a refusal, then after a second one. */
const REFUSAL_PAUSES_MS = [60_000, 120_000];
/** A `Retry-After` past this is not waited for: the rest of the run is reported unread. */
const MAX_PAUSE_MS = 180_000;

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Decide whether a NatGallery event is genuinely free.
 *
 * Returns true only when:
 *   - title or description matches /\bfree\b|\bcomplimentary\b|\bno charge\b/i, AND
 *   - no numeric price was extracted from the ticket block (priceMin == null), AND
 *   - the description does NOT contain a competing $N or S$N price expression.
 *
 * This rejects copy like "Free admission for citizens, S$5 for non-members"
 * which the prior regex would have flagged as is_free=true. The upsert-time
 * price-priority correction in lib/store/upsert-plan.ts is still the bottom-line guard:
 * a price > 0 always wins over an optimistic free flag.
 */
export function computeIsFree(
  title: string,
  description: string | null,
  priceMin: number | null | undefined,
  ticketProse?: string | null,
): boolean {
  // ticketProse is the lifted "Ticket Information:" block when available.
  // Past audits found 45 NatGallery events whose pages clearly said
  // "Free admission, no booking required" in this block but title/description
  // didn't carry the keyword — this fourth arg fixes that miss.
  const haystack = `${title} ${description ?? ""} ${ticketProse ?? ""}`;
  // Widened: free admission / free entry / free programme / FOC / no fee.
  if (!/\bfree\b|\bcomplimentary\b|\bno\s+charge\b|\bno\s+fee\b|\bfoc\b/i.test(haystack))
    return false;
  if (priceMin != null && priceMin > 0) return false;
  // Reject when a competing numeric price expression is present anywhere in
  // the haystack (description OR ticketProse). Match $5, $5.50, S$5, S$ 5 —
  // but tolerate $0 / "0" since that's free.
  const competingHaystack = `${description ?? ""} ${ticketProse ?? ""}`;
  const priceRe = /(?:S\$|\$)\s*(\d+(?:\.\d+)?)/gi;
  for (const m of competingHaystack.matchAll(priceRe)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n > 0) return false;
  }
  return true;
}

/** Derive a source_id slug from the page URL. Preserves case. */
export function slugFromUrl(url: string): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    const last = pathname.split("/").filter(Boolean).pop() ?? "";
    return last.replace(/\.html$/i, "").slice(0, 120);
  } catch {
    return "";
  }
}

type Page = Extract<Fetched<string>, { ok: true }>;
type Refusal = Extract<Fetched<string>, { ok: false }> & { headers?: Headers };
type Failure = Omit<FetchFailure, "count">;

/** Who answered, for the log: the site sits behind Cloudflare and Adobe's CDN. */
const EVIDENCE_HEADERS = ["server", "retry-after", "cf-ray", "cf-mitigated", "x-served-by"];

/** One request. A failure is not recorded here: `readPages` may ask again. */
async function fetchText(url: string): Promise<Page | Refusal> {
  let headers: Headers | undefined;
  const page = await fetchTextRecorded(
    "natgallery",
    url,
    {
      headers: { Accept: "text/html,application/xml;q=0.9" },
      redirect: "follow",
      timeoutMs: REQUEST_TIMEOUT_MS,
      record: () => {},
    },
    async (u, init) => {
      const res = await politeFetch(u, init);
      headers = res.headers;
      return res;
    },
  );
  return page.ok ? page : { ...page, headers };
}

const reasonOf = (f: Pick<FetchFailure, "error" | "status">) => f.error ?? `HTTP ${f.status}`;

/** Worth asking again: a rate limit, a server error, a timeout. Not a 403 or a 404. */
function isTransient(f: Refusal): boolean {
  return f.status === undefined || f.status === 429 || f.status >= 500;
}

/** A sitemap page that answers 404 or 410 is gone, and its row abandoned for real. */
const GONE = new Set([404, 410]);

/**
 * Read every url, `FETCH_CONCURRENCY` at a time, and wait out a site that
 * refuses us.
 *
 * WHY: on 2026-12-24 all 262 pages failed (1 timeout, 8 HTTP 503, 253 HTTP 429)
 * in 37 s, because a refusal did not stop the crawl. The limit was not about our
 * pace: visitsg's one request to this site, 3.6 s before the crawl began, got a
 * 429 too, and 23 earlier runs read the same pages at the same speed without
 * one. So the first 429, or a batch in which nothing loads, stops the
 * asking; after a pause the failed and unasked pages are asked for again. Pages
 * that fail one by one are asked for again the same way, at the end.
 *
 * A failure that a later try repairs is only logged. What is still unread after
 * the last pause is in `failed`, pages never asked for included: the caller must
 * record it.
 */
async function readPages(
  urls: string[],
  sleep: Sleep,
): Promise<{ pages: Page[]; failed: Failure[] }> {
  const pages: Page[] = [];
  const failed: Failure[] = [];
  const fail = (url: string, { status, error }: Refusal) =>
    failed.push({ source: "natgallery", url, ...(status === undefined ? { error } : { status }) });

  let queue = urls;
  for (let round = 0; ; round++) {
    const again: Array<{ url: string; failure: Refusal }> = [];
    let next = 0;
    let refused = false;
    while (next < queue.length && !refused) {
      const batch = queue.slice(next, next + FETCH_CONCURRENCY);
      next += batch.length;
      const results = await Promise.all(batch.map((url) => fetchText(url)));
      let transient = 0;
      for (const [i, result] of results.entries()) {
        if (result.ok) {
          pages.push(result);
        } else if (isTransient(result)) {
          transient++;
          again.push({ url: batch[i], failure: result });
          if (result.status === 429) refused = true;
        } else {
          fail(batch[i], result);
        }
      }
      if (transient === FETCH_CONCURRENCY) refused = true;
    }
    if (again.length === 0) return { pages, failed };

    const unasked = queue.slice(next);
    const { url, failure } = again.find((a) => a.failure.status === 429) ?? again[0];
    const retryAfter = again.map((a) => Number(a.failure.headers?.get("retry-after")) || 0);
    const pause = Math.max(REFUSAL_PAUSES_MS[round] ?? 0, ...retryAfter.map((s) => s * 1000));
    const givingUp = round >= REFUSAL_PAUSES_MS.length || pause > MAX_PAUSE_MS;
    const evidence = EVIDENCE_HEADERS.flatMap((h) => {
      const value = failure.headers?.get(h);
      return value ? [`${h}=${value}`] : [];
    });
    console.warn(
      `[natgallery] ${again.length} pages failed, ${unasked.length} not asked for yet: ` +
        `${reasonOf(failure)} from ${url} (${evidence.join(" ") || "no headers"}); ` +
        (givingUp ? "giving up" : `asking again in ${pause / 1000}s`),
    );
    if (givingUp) {
      for (const a of again) fail(a.url, a.failure);
      const error = `not requested, the site kept refusing (${reasonOf(failure)})`;
      for (const u of unasked) fail(u, { ok: false, error });
      return { pages, failed };
    }
    await sleep(pause);
    queue = [...again.map((a) => a.url), ...unasked];
  }
}

/** `HTTP 429 ×253, HTTP 503 ×8`, most frequent first. */
function countFailures(failed: Failure[]): string {
  const counts = new Map<string, number>();
  for (const what of failed.map(reasonOf)) counts.set(what, (counts.get(what) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([what, n]) => `${what} ×${n}`)
    .join(", ");
}

/**
 * `listed` holds the id of every page that loaded, event or not: a page whose
 * event this run dropped is still on the site. `leftOut` holds those of the
 * shows abroad.
 */
function extractEvents(pages: Page[]): {
  events: ScraperEvent[];
  listed: Set<string>;
  leftOut: Set<string>;
} {
  const events: ScraperEvent[] = [];
  const listed = new Set<string>();
  const leftOut = new Set<string>();
  for (const page of pages) {
    const id = slugFromUrl(page.finalUrl);
    if (id) listed.add(id);
    try {
      const ld = extractEventJsonLd(page.body);
      const event = extractEvent(ld, page.body, page.finalUrl);
      const abroad = event && placeAbroad(ld);
      if (abroad) {
        leftOut.add(event.source_id);
        reportAbroad(event, abroad);
      } else if (event) events.push(event);
    } catch (err) {
      recordStructureWarning({
        source: "natgallery",
        selector: "event page",
        detail: "an event page threw while it was parsed",
        url: page.finalUrl,
        sample: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { events, listed, leftOut };
}

/**
 * The hall of a show that the gallery holds in another country, or null for one at home. The
 * address of the place is no help: on 2026-12-25 it was the gallery's own for "Shanghai Art Museum,
 * 205 Shangnan Road, Pudong New District, Shanghai, P. R. China" too (#895). A room of the gallery
 * can be called after a city, and half of its places have the wing and not the gallery.
 */
const AT_HOME =
  /\b(?:singapore|national gallery|(?:city hall|supreme court) wing|city hall courtyard|padang (?:atrium|corridor))\b/i;

function placeAbroad(ld: JsonLdEvent | null): string | null {
  const name = [ld?.location ?? []].flat()[0]?.name?.trim() ?? "";
  return namesForeignPlace(name) && !AT_HOME.test(name) ? name : null;
}

function reportAbroad({ source_id, source_url, title }: ScraperEvent, place: string): void {
  recordStructureWarning({
    source: "natgallery",
    selector: "shows outside Singapore",
    detail: `${source_id} is outside Singapore, so it is not on the site`,
    subject: source_id,
    url: source_url ?? undefined,
    sample: `${title} (${place})`,
    kind: "overseas",
  });
}

/**
 * NatGallery's CMS uses several start_time placeholder conventions when the
 * event has no concrete time:
 *   - SGT 00:00 (used for guided tours and some exhibitions)
 *   - SGT 08:00 with start === end (the 08:00 SGT === museum opening hour
 *     placeholder used for long-running exhibitions, e.g. Tchang Ju Chi)
 *   - SGT 08:00 on both ends of a run of days (#435)
 *   - SGT 23:59 on both ends of a run of days (#774)
 * This helper recognises these shapes so applyWhenProse + the P1 fallback can
 * fire on them equally.
 */
export function looksLikePlaceholderStart(start: string, end: string | null | undefined): boolean {
  if (isSGTMidnight(start) || isDayEndRun(start, end)) return true;
  if (!end || !isOpeningStamp(start)) return false;
  // start === end is never a real event. Restrict to the exact 08:00 hour to
  // avoid false positives on real zero-duration events (which shouldn't exist
  // anyway, but be conservative).
  return new Date(start).getTime() === new Date(end).getTime() || endsOnStamp(start, end);
}

/** SGT 08:00, the hour the CMS stamps when nobody entered one. */
function isOpeningStamp(iso: string): boolean {
  const { hour, minute } = sgtParts(Date.parse(iso));
  return hour === 8 && minute === 0;
}

/** Whether a run of more than a day ends at the stamped 08:00. */
function endsOnStamp(start: string, end: string): boolean {
  return isOpeningStamp(end) && Date.parse(end) - Date.parse(start) > 86_400_000;
}

/** Whether a run of more than a day has SGT 23:59 on both ends: known days, unknown hours. */
function isDayEndRun(start: string, end: string | null | undefined): boolean {
  if (!end || Date.parse(end) - Date.parse(start) <= 86_400_000) return false;
  return [start, end].every((iso) => {
    const { hour, minute } = sgtParts(Date.parse(iso));
    return hour === 23 && minute === 59;
  });
}

/** A session longer than this is the opening hours of an exhibition, not a tour. */
const MAX_TOUR_MINUTES = 4 * 60;

type Hours = { [K in "start_time" | "end_time"]?: string | null };

/** Whether any session is that long. "10am - 12am" is 14 hours. */
function isOpeningHours(sessions: Hours[]): boolean {
  const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  return sessions.some((s) => {
    if (!s.start_time || !s.end_time) return false;
    const length = minutes(s.end_time) - minutes(s.start_time);
    return (length > 0 ? length : length + 24 * 60) > MAX_TOUR_MINUTES;
  });
}

/**
 * Apply "When:" prose to an event whose JSON-LD start_time looks like a
 * placeholder (`looksLikePlaceholderStart`). On a successful
 * parse:
 *   - raw_date_text becomes the prose
 *   - start_time becomes the first matching weekday at the parsed time
 *   - is_recurring is set true and pending occurrences are attached
 * On parse failure, raw_date_text is LEFT as the JSON-LD ISO date (which
 * has a year). Lifting yearless prose like "Sunday 2 March, 3pm" into
 * raw_date_text on parse failure caused runValidationAndAutoFix to
 * DeepSeek-guess a future year for the row — see
 * docs/audits/event/2026-06-21-fix-plan.md P1b.
 */
function applyWhenProse(event: ScraperEvent, prose: string | null): void {
  if (!looksLikePlaceholderStart(event.start_time, event.end_time)) return;
  if (!prose) return;

  const parsed = parseOccurrenceText(prose, prose, "natgallery");
  if (!parsed) return; // keep raw_date_text = JSON-LD ISO (has year)
  const isRun = event.end_time && endsOnStamp(event.start_time, event.end_time);
  const isStampedRun =
    (isRun && isOpeningStamp(event.start_time)) || isDayEndRun(event.start_time, event.end_time);
  const hours = { start_time: parsed.startTime, end_time: parsed.endTime };
  if (isStampedRun && isOpeningHours([hours, ...(parsed.occurrences ?? [])])) return;

  // Only lift the prose when we recovered a parseable schedule.
  event.raw_date_text = prose;

  const today = DateTime.now().setZone(SGT);
  const todayDate = today.toFormat("yyyy-MM-dd");
  // A tour that is open goes on from today, one that is not starts on its own day (#508).
  const opens = sgtDate(event.start_time);
  const fallbackStartDate = opens > todayDate ? opens : todayDate;
  // If the JSON-LD end is itself a placeholder (year 3000, 5-year span on a
  // midnight start, etc.), cap occurrence generation at 1 year out so we
  // don't materialise thousands of speculative weekly sessions.
  const useEndCap = looksLikePlaceholderEnd(event.start_time, event.end_time, prose);
  const oneYearOut = today.plus({ days: 365 }).toFormat("yyyy-MM-dd");
  const fallbackEndDate = useEndCap
    ? oneYearOut
    : event.end_time
      ? sgtDate(event.end_time)
      : fallbackStartDate;

  if (parsed.weekdays && parsed.weekdays.length > 0) {
    const run = {
      endDate: parsed.endDate ?? fallbackEndDate,
      weekdays: parsed.weekdays,
      startTime: parsed.startTime ?? undefined,
      endTime: parsed.endTime ?? undefined,
      slots: parsed.slots,
    };
    let occs = generateOccurrences({ ...run, startDate: parsed.startDate ?? fallbackStartDate });
    // A run whose last days hold no session keeps its last one, which is past: without
    // any it is a plain row, listed as on until the run ends (#435).
    if (occs.length === 0 && run.endDate >= todayDate) {
      occs = generateOccurrences({ ...run, startDate: opens }).slice(-1);
    }
    if (occs.length > 0) {
      const first = occs[0];
      event.start_time = `${first.date}T${first.start_time ?? "00:00:00"}+08:00`;
      if (first.end_time) event.end_time = `${first.date}T${first.end_time}+08:00`;
      event.is_recurring = true;
      event.recurrence_pattern = prose;
      event._pendingOccurrences = occs;
    }
  } else if (parsed.occurrences && parsed.occurrences.length > 0) {
    const first = parsed.occurrences[0];
    event.start_time = `${first.date}T${first.start_time ?? "00:00:00"}+08:00`;
    if (first.end_time) event.end_time = `${first.date}T${first.end_time}+08:00`;
    event.is_recurring = true;
    event.recurrence_pattern = prose;
    event._pendingOccurrences = parsed.occurrences;
  }
}

/**
 * Give a festival programme the days and the hours of its page (#864). The JSON-LD has
 * only the first and the last day, so "16, 23, 30 Jan" read as open on every day between.
 *
 * All sessions are kept, also those that are over: the row starts on the first day, by
 * which `repeatedProgrammes` finds the page that the programme can have besides this one.
 * An installation that is open every day stays one row, as an exhibition does (#435).
 */
function applyProgrammeTimes(event: ScraperEvent, html: string): void {
  if (!looksLikePlaceholderStart(event.start_time, event.end_time)) return;
  const times = extractProgrammeTimes(html);
  if (!times && isNatGalleryProgrammeUrl(event.source_url ?? "")) {
    recordStructureWarning({
      source: "natgallery",
      selector: "programme hours",
      detail:
        "a programme is stored without its days and hours: its page has no <b>When:</b> and " +
        "<b>Time:</b> with a <div> behind each",
      url: event.source_url ?? undefined,
    });
  }
  if (!times || /^all day$/i.test(times.time)) return;

  const sessions = readProgrammeSessions(times);
  if (!sessions) {
    recordStructureWarning({
      source: "natgallery",
      selector: "programme hours",
      subject: event.source_id,
      detail: `"${event.title}" is stored without its hours: its When and Time do not read`,
      url: event.source_url ?? undefined,
      sample: `${times.when} | ${times.time}`,
      kind: "unwritten",
    });
    return;
  }
  const [first, last] = [sessions[0], sessions.at(-1)!];
  event.start_time = `${first.date}T${first.start_time}:00+08:00`;
  event.end_time =
    last.start_time && last.end_time
      ? sessionEndIso(last.date, last.start_time, last.end_time)
      : null;
  const openDays = new Set(sessions.map((s) => s.date)).size;
  const isOpenDaily = openDays > 1 && openDays === dayDiff(last.date, first.date) + 1;
  if (isOpenDaily && isOpeningHours(sessions)) return;

  event.is_recurring = sessions.length > 1;
  // One session is written as well, so that a day which was taken off leaves the site.
  event._pendingOccurrences = sessions;
}

/**
 * Detect placeholder end timestamps coming from NatGallery's CMS.
 *   - end year ≥ 2099  (e.g. 3000-05-26)
 *   - SGT-midnight start with span > 365 days (long-running exhibitions)
 *   - end ≤ start + 1 minute (the OUTBOUND-style 11:33 → 11:34)
 *   - SGT 08:00 on both ends, more than a day apart
 *
 * The two multi-day shapes also fit a real long run, so an end that the page's
 * own "When:" line (`when`) states is kept: SINGAPORAMA ("9 Jan – 14 Mar 2027")
 * was off the site from its second day (#429).
 *
 * Used as the P1 fallback when P2 ("When:" prose parsing) cannot recover a
 * real schedule. We only null out end_time; start_time is left untouched so
 * upsert dedup on (source, source_id) does not roll the date forward on each
 * scraper run.
 */
export function looksLikePlaceholderEnd(
  start: string,
  end: string | null | undefined,
  when?: string | null,
): boolean {
  if (!end) return false;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  if (new Date(end).getUTCFullYear() >= 2099) return true;
  if (e - s <= 60_000) return true;
  if (when && whenLineEndsOn(when, end)) return false;
  if (isSGTMidnight(start) && (e - s) / 86_400_000 > 365) return true;
  return looksLikePlaceholderStart(start, start) && endsOnStamp(start, end);
}

/** The event a loaded page holds, or null when it holds none we can use. */
function extractEvent(ev: JsonLdEvent | null, html: string, finalUrl: string): ScraperEvent | null {
  if (!ev || !ev.name || !ev.startDate || !ev.endDate) return null;

  // Roadmap I2 — JSON-LD placeholder sanitisation. NatGallery's existing
  // `looksLikePlaceholderEnd` only covers the 2099 / SGT-midnight-far-future
  // shapes; the `0001-01-01` HeritageFest-style sentinel slips past it. The
  // shared `looksLikePlaceholderInstant` predicate generalises both classes,
  // so we apply it once here as a defence-in-depth check. If START is a
  // sentinel we drop the event (no schedule can be recovered); if only END
  // is a sentinel we hand off to the existing P2 prose lift, which already
  // knows how to null end_time when prose says "Ongoing".
  if (looksLikePlaceholderInstant(ev.startDate)) return null;

  const sourceId = slugFromUrl(finalUrl);
  if (!sourceId) return null;

  const title = ev.name.trim();
  const description = ev.description
    ? ev.description.trim().replace(/\r\n/g, "\n").slice(0, 500)
    : null;
  const imageUrl =
    Array.isArray(ev.image) && ev.image.length > 0 && ev.image[0].startsWith("http")
      ? ev.image[0]
      : null;

  const event: ScraperEvent = {
    title,
    description,
    start_time: ev.startDate,
    end_time: ev.endDate,
    is_free: false,
    is_sold_out: false,
    ticket_url: finalUrl,
    image_url: imageUrl,
    source: "natgallery",
    raw_date_text: ev.startDate,
    source_id: sourceId,
    source_url: finalUrl,
  };

  // Schema.org JSON-LD on NatGallery does not include offers/price; lift any
  // numeric amount from the visible "Ticket Information:" block.
  const ticketProse = extractTicketBlock(html);
  if (ticketProse) {
    const price = parseTicketPrice(ticketProse);
    if (price) {
      event.price_min = price.min;
      event.price_max = price.max;
      event.currency = price.currency;
    }
  }

  event.is_free = computeIsFree(title, description, event.price_min, ticketProse);

  const when = extractWhenBlock(html);
  applyWhenProse(event, when);
  applyProgrammeTimes(event, html);

  // Read off the two stamps while both are there: a filler end is cleared below.
  const hasNoHour = !event.is_recurring && isDayEndRun(event.start_time, event.end_time);
  // P1 fallback: if P2 didn't parse a real schedule and the JSON-LD end is a
  // placeholder, null end_time so the UI shows only a date range / no end.
  if (!event.is_recurring && looksLikePlaceholderEnd(event.start_time, event.end_time, when)) {
    event.end_time = null;
  }
  // Midnight says that no hour is known. After the check above, to which a run of
  // more than a year from midnight has a filler end.
  if (hasNoHour) event.start_time = `${sgtDate(event.start_time)}T00:00:00+08:00`;

  return event;
}

export const scrapeNatGallery = defineSource({
  source: "natgallery",
  listing: "complete",
  collect: collectNatGallery,
});

/**
 * The festival programmes that also have a page of their own: same title, same
 * start day. The own page is the fuller one (POP! Quiz: the fee), and dedup would keep
 * both rows. It takes over the sessions that only the festival page tells apart.
 *
 * An own page in `skipped` was not read, because its stored event is over, so only
 * its slug can tell (`POP-Quiz` and `pop-quiz`). That counts for a programme that is
 * over too: a later festival can use the slug again.
 */
function repeatedProgrammes(events: ScraperEvent[], skipped: string[]): Set<ScraperEvent> {
  const isProgramme = (e: ScraperEvent) => isNatGalleryProgrammeUrl(e.source_url ?? "");
  const key = (e: ScraperEvent) => `${e.title.toLowerCase()}|${sgtDate(e.start_time)}`;
  const ownPages = new Map(events.filter((e) => !isProgramme(e)).map((e) => [key(e), e]));
  const overPages = new Set(
    skipped.filter((u) => !isNatGalleryProgrammeUrl(u)).map((u) => slugFromUrl(u).toLowerCase()),
  );
  // A recurring event's end is that of one session, so it cannot say it is over.
  const repeatsOverPage = (e: ScraperEvent) =>
    overPages.has(e.source_id.toLowerCase()) && !e.is_recurring && hasEndedPastGrace(e);
  const repeats = events.filter(
    (e) => isProgramme(e) && (ownPages.has(key(e)) || repeatsOverPage(e)),
  );
  // POP! Quiz is on 15 and 22 January, and its own page gives the two as one run (#864).
  for (const programme of repeats) {
    const own = ownPages.get(key(programme));
    if (!own || own._pendingOccurrences || !programme._pendingOccurrences) continue;
    own.is_recurring = programme.is_recurring;
    own._pendingOccurrences = programme._pendingOccurrences;
  }
  return new Set(repeats);
}

/** `sleep` is for a test, which must not really wait. */
async function collectNatGallery({
  sleep = realSleep,
}: { sleep?: Sleep } = {}): Promise<Collected | null> {
  const sitemap = await readPages([SITEMAP_URL], sleep);
  // The sitemap is the only listing, so without it a zero is never real.
  if (sitemap.pages.length === 0) {
    for (const f of sitemap.failed) recordListingFailure(f);
    throw new Error(`[natgallery] Could not fetch sitemap: ${reasonOf(sitemap.failed[0])}`);
  }

  const allUrls = parseSitemapXml(sitemap.pages[0].body);
  const listedUrls = filterNatGalleryEventUrls(allUrls);
  // The sitemap keeps every past event: 223 of the 262 pages read on 2026-12-23
  // were for events long over.
  const ended = await loadEndedRowIds("natgallery", { knownEndOnly: true });
  const skipped = listedUrls.filter((u) => ended.has(slugFromUrl(u)));
  const eventUrls = listedUrls.filter((u) => !ended.has(slugFromUrl(u)));
  const counts =
    `${allUrls.length} total URLs, ${listedUrls.length} event URLs after filter, ` +
    `${skipped.length} skipped (row ended)`;
  console.log(`[natgallery] Sitemap: ${counts}`);

  const { pages, failed } = await readPages(eventUrls, sleep);
  const unread = failed.filter((f) => !f.status || !GONE.has(f.status)).length;
  const answered = eventUrls.length - unread;
  // `fewEscalate`: each page is an event, so one we could not read is one we lost.
  recordSweepFailures(failed, eventUrls.length, { fewEscalate: true, answered });
  const { events, listed, leftOut } = extractEvents(pages);
  console.log(`[natgallery] Parsed ${events.length} events from ${eventUrls.length} pages`);

  // Dedup by source_id (in case sitemap contains redirect duplicates)
  const seen = new Set<string>();
  const repeats = repeatedProgrammes(events, skipped);
  const unique = events.filter((e) => {
    if (repeats.has(e) || seen.has(e.source_id)) return false;
    seen.add(e.source_id);
    return true;
  });
  const repeated = new Set([...repeats].map((e) => e.source_id).filter((id) => !seen.has(id)));
  // A page that loaded but yielded no event is watched, not abandoned (#419).
  const unwritten = new Set(
    [...listed].filter((id) => !seen.has(id) && !repeated.has(id) && !leftOut.has(id)),
  );
  const coverage = {
    read: answered,
    // A sitemap with no page to read says nothing about the stored rows.
    total: eventUrls.length || null,
    unit: "event pages",
  };

  // The gallery always has something on, so a run with no event has failed. It says
  // so after the abandoned-row check: a check that was skipped keeps yesterday's
  // warning going. On 2026-12-24 it did not run, and the digest called that cleared.
  const failWithoutEvents = async () => {
    if (unique.length > 0) return;
    const what =
      eventUrls.length === 0
        ? "no event page to read, expected <loc> addresses like /sg/en/talks/<name>.html"
        : `none of the ${eventUrls.length} event pages gave an event: ${pages.length} loaded` +
          (failed.length > 0 ? `; ${countFailures(failed)}` : "");
    const bytes = sitemap.pages[0].body.length;
    throw new Error(`[natgallery] ${what}; ${bytes}-byte sitemap: ${counts}`);
  };

  return { events: unique, unwritten, repeated, leftOut, coverage, afterwards: failWithoutEvents };
}
