/**
 * Esplanade scraper — sitemap + per-event JSON-LD pipeline.
 *
 * Esplanade's `/whats-on` listing is fully client-rendered; server HTML
 * exposes no event data. The previous implementation tried three HTML
 * extraction strategies and produced 0 events in production (audit
 * 2026-04-29). We now follow the same pattern as NatGallery:
 *
 *   1. Fetch sitemap.xml
 *   2. Filter to `/whats-on/<year>/<slug>` and
 *      `/whats-on/festivals-and-series/<festival>/<year>/<slug>` URLs whose
 *      year is current year or later
 *   3. Drop pages whose row has ended (`loadEndedRowIds`), put later years
 *      first, and read at most MAX_DETAIL_FETCHES — reporting a BUDGET
 *      truncation when more were eligible (see `selectDetailUrls`)
 *   4. For each URL, fetch the detail page and parse the `__NEXT_DATA__`
 *      event node (the 2026-08-24 rebuild), falling back to the schema.org
 *      Event JSON-LD block; a loaded page that yields neither is reported
 *   5. Convert Esplanade's US-format startDate / endDate strings to ISO
 *      ("6/25/2026 12:00:00 AM +08:00" → "2026-06-25T00:00:00.000+08:00")
 *   6. Lift the visible "Tickets from $XX" price label from body prose
 */

import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { parseSitemapXml } from "../lib/fetch/sitemap-parser.js";
import { extractEventJsonLd } from "../lib/jsonld/jsonld-extractor.js";
import {
  explainEsplanadeMiss,
  filterEsplanadeEventUrls,
  parseEsplanadeDate,
  extractEsplanadeNextData,
} from "../lib/handlers/esplanade-event.js";
import { extractEsplanadePrice } from "../lib/handlers/esplanade-price.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
} from "../lib/occurrences/occurrence-generator.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import type { ScraperEvent } from "@sg-today/types";
import { recordFetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { loadEndedRowIds } from "../lib/store/ended-rows.js";

const BASE_URL = "https://www.esplanade.com";
const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const FETCH_CONCURRENCY = 5;
const FETCH_TIMEOUT_MS = 15_000;
/**
 * Hard ceiling on detail-page fetches per run — a guard against a filter that
 * suddenly matches the whole 3,500-URL sitemap, NOT a sampling knob.
 *
 * It was 200 until 2026-12-06, and silently cut the run to the sitemap's first
 * 200 pages: plain `/whats-on/2026/` URLs listed alphabetically and mostly
 * closed. Every `/whats-on/2027/` page and all 933 festival-and-series pages
 * sat past it (festival rows last written 2026-09-27; 6 live esplanade rows in
 * December). The live candidate set was 1,164, so the ceiling sits above it;
 * ended rows are skipped first, so a normal run reads far fewer. When more are
 * still eligible, the run reports a BUDGET truncation, which escalates.
 */
export const MAX_DETAIL_FETCHES = 1200;

export function slugFromUrl(url: string): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    return pathname
      .replace(/^\/+|\/+$/g, "")
      .split("/")
      .slice(-2)
      .join("-")
      .slice(0, 120);
  } catch {
    return "";
  }
}

async function fetchText(
  url: string,
  recordRejection = recordFetchFailure,
): Promise<{ text: string; finalUrl: string } | null> {
  try {
    const res = await politeFetch(url, {
      headers: { "User-Agent": SGTODAY_UA, Accept: "text/html,application/xml;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Recorded, not swallowed: an upstream rejection and an empty listing
      // both yield 0 events, and they need opposite fixes.
      recordRejection({ source: "esplanade", url, status: res.status });
      return null;
    }
    return { text: await res.text(), finalUrl: res.url || url };
  } catch (err) {
    recordFetchFailure({
      source: "esplanade",
      url,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** The `<year>` segment of either event-URL shape; 0 when absent. */
function urlYear(url: string): number {
  try {
    const m = /\/(\d{4})\/[^/]+\/?$/.exec(new URL(url).pathname);
    return m ? Number.parseInt(m[1], 10) : 0;
  } catch {
    return 0;
  }
}

/**
 * Choose this run's detail pages from the year-filtered sitemap URLs.
 *
 *   - drop pages whose row ended (`endedIds`, keyed by `slugFromUrl`): the
 *     budget used to go on re-reading closed shows;
 *   - later years first, sitemap order within a year: the sitemap lists the
 *     current year's plain pages first, which is how next year's and every
 *     festival page fell past the old cap;
 *   - at most `budget`. `eligible` is the count before the cap, so the caller
 *     can say how many it did not read.
 */
export function selectDetailUrls(
  urls: string[],
  endedIds: Set<string>,
  budget: number,
): { selected: string[]; eligible: number; skippedEnded: number } {
  const open = urls.filter((u) => !endedIds.has(slugFromUrl(u)));
  // Array.prototype.sort is stable, so sitemap order survives within a year.
  const ordered = [...open].sort((a, b) => urlYear(b) - urlYear(a));
  return {
    selected: ordered.slice(0, budget),
    eligible: open.length,
    skippedEnded: urls.length - open.length,
  };
}

/**
 * A detail page that LOADED but yielded no event. Withdrawn shows are logged
 * (declining them is pinned behaviour); anything else is a structure warning —
 * the miss used to vanish without a word (1 of 200 pages on 2026-12-06).
 */
function reportNoEvent(url: string, html: string, jsonLd: string): null {
  const why = explainEsplanadeMiss(html);
  if (why.cancelled) {
    console.log(`[esplanade] "${why.title}" is withdrawn and has no dates — skipped (${url})`);
    return null;
  }
  const detail =
    `detail page loaded but yielded no event — __NEXT_DATA__: ${why.reason}; ` +
    `JSON-LD: ${jsonLd}`;
  console.error(`[esplanade] ${detail} (${url})`);
  recordStructureWarning({
    source: "esplanade",
    selector:
      "detail __NEXT_DATA__ fields.content (EventTitle + DateScheduleByDays / " +
      "DateAndTimeItems), else JSON-LD Event",
    detail,
    url,
    sample: why.title ?? (typeof html === "string" ? html.slice(0, 300) : undefined),
  });
  return null;
}

/**
 * Build an event from the rebuilt site's `__NEXT_DATA__` blob.
 *
 * Tried BEFORE the legacy JSON-LD path (see `extractEsplanadeNextData`'s header
 * for the 2026-08-24 rebuild that made the JSON-LD path return null for every
 * URL). Returns null when the page isn't the new shape, so the caller falls
 * through to the legacy path rather than losing the event.
 */
function buildFromNextData(html: string, finalUrl: string): ScraperEvent | null {
  const nd = extractEsplanadeNextData(html);
  if (!nd) return null;

  const sourceId = slugFromUrl(finalUrl);
  if (!sourceId) return null;

  const description = nd.description
    ? nd.description
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500)
    : null;
  const categoryHint = `${nd.title} ${nd.venue ?? ""}`;

  // Prefer the structured tier prices from the blob; fall back to the HTML
  // price table so a page that omits the tabs still gets a price.
  const tablePrice = extractEsplanadePrice(html);
  const hasBlobPrice = nd.priceMin !== null && nd.priceMax !== null;
  // A 0/0 tier set means free admission, not a $0 ticket.
  const blobIsFree = hasBlobPrice && nd.priceMax === 0;
  const isFree =
    blobIsFree ||
    tablePrice?.isFree === true ||
    (!hasBlobPrice &&
      tablePrice === null &&
      /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${nd.title} ${description ?? ""}`));

  const paidTable = tablePrice && !tablePrice.isFree ? tablePrice : null;
  const priceFields =
    hasBlobPrice && !blobIsFree
      ? { price_min: nd.priceMin, price_max: nd.priceMax, currency: "SGD" }
      : paidTable
        ? { price_min: paidTable.min, price_max: paidTable.max, currency: paidTable.currency }
        : {};

  return {
    title: nd.title,
    description,
    start_time: nd.startTime,
    end_time: nd.endTime,
    category: categorizeEvent(categoryHint, description, isFree, "esplanade"),
    is_free: isFree,
    is_sold_out: false,
    ticket_url: finalUrl,
    image_url: null,
    source: "esplanade",
    // The blob's own instant, so a learned rule trains on the same text the
    // rule layer will later be given for this source.
    raw_date_text: nd.startTime,
    source_id: sourceId,
    source_url: finalUrl,
    ...priceFields,
    // One day is no series, but its shows are written all the same: that takes the
    // nights off the site that a cancellation left behind.
    is_recurring: nd.isRun,
    ...(nd.shows.length > 0 && { _pendingOccurrences: nd.shows }),
  };
}

async function fetchAndExtract(url: string): Promise<ScraperEvent | null> {
  const fetched = await fetchText(url);
  if (!fetched) return null;

  // New shape first (2026-08-24 rebuild), legacy JSON-LD as fallback.
  const fromNextData = buildFromNextData(fetched.text, fetched.finalUrl);
  if (fromNextData) return fromNextData;

  const ev = extractEventJsonLd(fetched.text);
  if (!ev || !ev.name) return reportNoEvent(url, fetched.text, "no Event block");

  const startTime = parseEsplanadeDate(ev.startDate);
  if (!startTime) {
    return reportNoEvent(url, fetched.text, `Event startDate unparseable (${ev.startDate})`);
  }

  const endTime = parseEsplanadeDate(ev.endDate);

  const finalUrl = fetched.finalUrl;
  const sourceId = slugFromUrl(finalUrl);
  if (!sourceId) return reportNoEvent(url, fetched.text, `no source id from ${finalUrl}`);

  const title = ev.name.trim();
  const description = ev.description
    ? ev.description.trim().replace(/\r\n/g, "\n").slice(0, 500)
    : null;
  const imageUrl =
    Array.isArray(ev.image) && ev.image.length > 0 && ev.image[0].startsWith("http")
      ? ev.image[0]
      : null;
  const venueLabel =
    typeof ev.location === "object" && ev.location !== null
      ? ((ev.location as { name?: string }).name?.trim() ?? null)
      : null;
  const categoryHint = `${title} ${venueLabel ?? ""}`;

  const price = extractEsplanadePrice(fetched.text);

  // is_free signal:
  //   - explicit free-admission detection from extractEsplanadePrice (signal 4),
  //     OR
  //   - title/description prose mentions "free" / "complimentary" AND we found
  //     no paid price signal (legacy fallback for cards whose body prose is
  //     the only marker).
  const isFree =
    price?.isFree === true ||
    (price === null &&
      /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${title} ${description ?? ""}`));

  // Only forward numeric tier prices to the DB; the isFree=true case carries
  // 0/0 amounts which we don't want to persist as price_min/max.
  const paidPrice = price && !price.isFree ? price : null;

  return {
    title,
    description,
    start_time: startTime,
    end_time: endTime,
    category: categorizeEvent(categoryHint, description, isFree, "esplanade"),
    is_free: isFree,
    is_sold_out: false,
    ticket_url: finalUrl,
    image_url: imageUrl,
    source: "esplanade",
    raw_date_text: ev.startDate ?? null,
    source_id: sourceId,
    source_url: finalUrl,
    ...(paidPrice
      ? { price_min: paidPrice.min, price_max: paidPrice.max, currency: paidPrice.currency }
      : {}),
  };
}

async function processBatch(urls: string[]): Promise<ScraperEvent[]> {
  const results: ScraperEvent[] = [];
  for (let i = 0; i < urls.length; i += FETCH_CONCURRENCY) {
    const batch = urls.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((u) => fetchAndExtract(u)));
    settled.forEach((s, i) => {
      if (s.status === "fulfilled") {
        if (s.value) results.push(s.value);
        return;
      }
      // A rejected page used to be skipped without a word.
      const message = s.reason instanceof Error ? s.reason.message : String(s.reason);
      console.error(`[esplanade] detail handler threw: ${message} (${batch[i]})`);
      recordStructureWarning({
        source: "esplanade",
        selector: "fetchAndExtract",
        detail: `detail page handler threw: ${message}`,
        url: batch[i],
      });
    });
  }
  return results;
}

export async function scrapeEsplanade(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const sitemap = await fetchText(SITEMAP_URL, recordListingFailure);
  if (!sitemap) {
    console.warn("[esplanade] Could not fetch sitemap");
    return { found: 0, created: 0, updated: 0 };
  }

  const allUrls = parseSitemapXml(sitemap.text);
  const minYear = new Date().getUTCFullYear();
  const candidates = filterEsplanadeEventUrls(allUrls, minYear);
  const ended = await loadEndedRowIds("esplanade");
  const {
    selected: eventUrls,
    eligible,
    skippedEnded,
  } = selectDetailUrls(candidates, ended, MAX_DETAIL_FETCHES);
  console.log(
    `[esplanade] Sitemap: ${allUrls.length} total URLs, ${candidates.length} event URLs ` +
      `year>=${minYear}, ${skippedEnded} skipped (row ended), ${eventUrls.length} to read`,
  );
  if (eligible > eventUrls.length) {
    const detail =
      `listing truncated: ${eligible} detail pages to read (${candidates.length} in the ` +
      `sitemap, ${skippedEnded} skipped as ended) but the fetch budget is ` +
      `${MAX_DETAIL_FETCHES} — ${eligible - eventUrls.length} not read this run, ` +
      "earliest year first";
    console.error(`[esplanade] ${detail}`);
    recordStructureWarning({
      source: "esplanade",
      selector: "sitemap event URLs (MAX_DETAIL_FETCHES)",
      detail,
      url: SITEMAP_URL,
      truncation: "budget",
    });
  }

  if (eventUrls.length === 0) return { found: 0, created: 0, updated: 0 };

  const events = await processBatch(eventUrls);
  console.log(`[esplanade] Parsed ${events.length} events from ${eventUrls.length} pages`);

  // Dedup by source_id (in case the sitemap holds duplicates)
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    if (seen.has(e.source_id)) return false;
    seen.add(e.source_id);
    return true;
  });

  if (unique.length === 0) return { found: 0, created: 0, updated: 0 };

  // Generate occurrences for events whose schedule looks recurring
  for (const event of unique) {
    if (event._pendingOccurrences) continue; // the page listed its shows
    if (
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

      const parsed = parseOccurrenceText(scheduleText, scheduleText, "esplanade");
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
        if (occs.length > 0) event._pendingOccurrences = occs;
      }
    }
  }

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  const { created, updated } = await upsertEvents(unique, {
    afterWrite: (written) => persistPendingOccurrences("esplanade", written),
  });

  return { found: unique.length, created, updated };
}
