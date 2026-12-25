import { DateTime } from "luxon";
import { inChunks } from "@sg-today/supabase-client";
import { fetchJsonRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { reportPageCap, withinBudget } from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import {
  attachRunSessions,
  type GbtbDateResult,
  handle,
  inYearOfWeekdays,
  parseDateRangeDetailed,
} from "../lib/handlers/gbtb.js";
import {
  GBTB_SITE,
  type GBTBItem,
  gbtbInfoText,
  gbtbItemToEvent,
  type GBTBResponse,
  gbtbSourceId,
} from "../lib/handlers/gbtb-listing.js";
import { extractGbtbPrice } from "../lib/handlers/gbtb-price.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { ID_CHUNK } from "../lib/store/ended-rows.js";
import { supabase } from "../lib/store/supabase.js";
import { SGT, toUtcIso } from "../lib/dates/sgt-time.js";
import type { ScraperEvent } from "@sg-today/types";

const pageUrl = (page: number) =>
  `${GBTB_SITE}/en/things-to-do/calendar-of-events/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p${page}.op.and.json?limit=20`;
/** A guard, not a sample: the calendar had 2 pages on 2026-12-20. */
const MAX_PAGES = 5;
// Detail-page enrichment for price extraction. The list API doesn't expose
// price; the prose ("Admission From $12", "Activity Fee $15") only lives on
// the detail page. Cap covers GBTB's typical upcoming window with headroom.
const DETAIL_CONCURRENCY = 5;
const MAX_DETAIL_FETCHES = 100;

export const scrapeGBTB = defineSource({
  source: "gbtb",
  listing: "complete",
  collect: collectGBTB,
});

async function collectGBTB(): Promise<Collected | null> {
  const { items, coverage } = await readCalendar();

  const dated: Array<{ item: GBTBItem & { title: string }; date: GbtbDateResult }> = [];
  const unwritten = new Set<string>();
  for (const item of items) {
    const { title } = item;
    const text = gbtbInfoText(item);
    if (title && text) {
      const info = inYearOfWeekdays(text, title);
      dated.push({ item: { ...item, title, info }, date: parseDateRangeDetailed(info, title) });
    } else if (item.url) {
      // Without a date text it was written on today's date, and moved on with every run (#710).
      unwritten.add(gbtbSourceId(item));
    }
  }
  if (dated.length === 0 && unwritten.size === 0) return null;

  const storedStarts = await loadStoredStarts(
    dated.filter(({ date }) => date.kind === "until").map(({ item }) => gbtbSourceId(item)),
  );
  const events: ScraperEvent[] = [];
  const unread: ScraperEvent[] = [];
  // Those among them whose own day is not on the calendar (#598).
  const undated = new Set<ScraperEvent>();
  for (const { item, date } of dated) {
    const { isRead, ...times } = await resolveTimes(item, date, storedStarts);
    const event = gbtbItemToEvent(item, { ...times, weekdays: date.weekdays });
    events.push(event);
    if (!isRead) unread.push(event);
    if (!isRead && date.settled) undated.add(event);
  }

  // DeepSeek answers in parallel and before the prices and the sessions, so that one
  // timeout of 5 minutes stalls no other event and the row is written with the answer.
  await mapWithConcurrency(unread, DEEPSEEK_CONCURRENCY, (event) =>
    applyDateAutoFix(event, "gbtb"),
  );
  await addPrices(events);
  for (const event of events) {
    // Its first session would be today, where the row waits for the backstop.
    if (undated.has(event) && event.review_status !== "auto_resolved") continue;
    attachRunSessions(event);
  }

  return { events, unwritten, coverage };
}

/**
 * The events of every page of the calendar, and how far the walk got against the site's
 * own page count: the abandoned-row check runs only when it reached the end.
 */
async function readCalendar(): Promise<{
  items: GBTBItem[];
  coverage: NonNullable<Collected["coverage"]>;
}> {
  const items: GBTBItem[] = [];
  // Those of `searchResults`, read because `items` was gone. They may have no date text.
  const searchOnly = new Set<GBTBItem>();
  let read = 0;
  let total: number | null = null;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await readPage(page);
    if (!data) break;

    read = page;
    if (data.totalPages !== undefined) total = data.totalPages;

    // Prefer items (has detail/date) over searchResults (fallback)
    const results = data.items?.length ? data.items : (data.searchResults ?? []);
    console.log(
      `[gbtb] Page ${page}: ${results.length} items (source: ${data.items?.length ? "items" : "searchResults"})`,
    );
    items.push(...results);
    if (!data.items) for (const item of results) searchOnly.add(item);

    if (
      results.length === 0 ||
      (data.totalPages !== undefined &&
        Math.max(page, data.currentPageNum ?? page) >= data.totalPages)
    ) {
      // A 200 with no items before the last page (a WAF or maintenance
      // answer) is a gap in the listing, not its end.
      if (results.length === 0 && total !== null && page < total) {
        recordStructureWarning({
          source: "gbtb",
          selector: "calendar-of-events JSON items",
          detail: `page ${page} of ${total} came back empty, before the listing's last page`,
          url: pageUrl(page),
        });
      }
      break;
    }
    if (page === MAX_PAGES) reportPageCap({ source: "gbtb", url: pageUrl(1), read: page, total });
  }

  reportMissingFields({
    source: "gbtb",
    list: "items",
    url: pageUrl(1),
    events: items,
    fields: { title: (e) => e.title, info: (e) => gbtbInfoText(e) || searchOnly.has(e) },
    nameOf: (e) => e.title ?? e.url,
  });
  return { items, coverage: { read, total, unit: "pages" } };
}

/** One page of the calendar, or null when the answer is not one. The digest says why. */
async function readPage(page: number): Promise<GBTBResponse | null> {
  const url = pageUrl(page);
  const listing = await fetchJsonRecorded<GBTBResponse>("gbtb", url, {
    acceptJson: true,
    record: recordListingFailure,
    notJson: {
      selector: "calendar-of-events JSON",
      detail: "listing answered 200 with a body that is not JSON",
    },
  });
  if (!listing.ok) {
    const { status, error } = listing;
    if (status) {
      console.warn(`[gbtb] HTTP ${status} on page ${page}`);
    } else if (listing.notJson) {
      console.error(`[gbtb] Page ${page} answered 200 with a body that is not JSON: ${error}`);
    } else {
      console.error(`[gbtb] Fetch error on page ${page}: ${error}`);
    }
    return null;
  }
  const data = listing.body;

  // No empty answer of the site has been recorded, so a first page that states
  // a total of zero may leave both lists out.
  const statesNoEvents = page === 1 && (data?.totalPages === 0 || data?.resultTotal === 0);
  if (Array.isArray(data?.items) || statesNoEvents) return data;

  const hasFallback = Array.isArray(data?.searchResults);
  const detail = hasFallback
    ? "listing answered 200 without items, so searchResults was read"
    : "listing answered 200 with neither items nor searchResults";
  console.error(`[gbtb] Page ${page}: ${detail}`);
  recordStructureWarning({ source: "gbtb", selector: "items", detail, url });
  return hasFallback ? data : null;
}

/**
 * The stored start of each of these rows. A failed read is not "no row" (#95): the end date
 * would be written over the real start, and every later run would keep it. So it fails the
 * run, before any write.
 */
async function loadStoredStarts(ids: string[]): Promise<Map<string, string>> {
  const chunks = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const { data, error } = await supabase
      .from("events")
      .select("source_id, start_time")
      .eq("source", "gbtb")
      .in("source_id", chunk);
    if (error) {
      throw new Error(
        `[gbtb] reading the stored start_time of ${chunk.join(", ")} failed: ${error.message}`,
      );
    }
    return data ?? [];
  });
  return new Map(chunks.flat().map((row) => [row.source_id, row.start_time]));
}

/**
 * When an event starts and ends. `isRead` is false when no parser reads its day, and
 * `applyDateAutoFix` then asks DeepSeek.
 */
async function resolveTimes(
  item: GBTBItem,
  date: GbtbDateResult,
  storedStarts: Map<string, string>,
): Promise<{ start: string; end: string | null; isRead: boolean }> {
  // "Until 30 Jun 2026" is an exhibition that has opened, and names no start. The parsers
  // of the pipeline would answer today and move the start on with every run. Without a
  // stored start it is the end date, so that every run writes the same.
  if (date.kind === "until" && date.end) {
    const start = storedStarts.get(gbtbSourceId(item)) ?? date.end;
    return { start, end: date.end, isRead: true };
  }

  // DB rules → shared parsers → source handler, or only the handler for a settled text.
  const infoText = gbtbInfoText(item);
  const schedule = date.settled ? handle(infoText) : await extractDateTime(infoText, "gbtb");
  const times = schedule && scheduleToISO(schedule);
  if (times) return { start: times[0], end: times[1], isRead: true };

  // A day the gbtb parser cannot read ("Sat, 13 Mar"): hold the row on today's SGT date
  // with no time (SGT midnight) until applyDateAutoFix answers. The parser's own fallback
  // is UTC midnight of that date, which is 08:00 SGT.
  const start =
    date.kind === "fallback" ? toUtcIso(DateTime.now().setZone(SGT).startOf("day")) : date.start;
  return { start, end: date.end, isRead: false };
}

/**
 * Reads the price of each event that is not free from its own page, where it stands in
 * labelled prose ("Admission From $12"). An event without one stays without a price. A page
 * that fails to load goes to the digest through `recordSweepFailures` (#574).
 */
async function addPrices(events: ScraperEvent[]): Promise<void> {
  const unpriced = events.filter((e) => !e.is_free && e.source_url);
  const toEnrich = withinBudget(unpriced, MAX_DETAIL_FETCHES, (listed) => ({
    source: "gbtb",
    selector: "event pages (MAX_DETAIL_FETCHES)",
    detail:
      `read ${MAX_DETAIL_FETCHES} of ${listed} event pages, so the prices of the other ` +
      `${listed - MAX_DETAIL_FETCHES} are not checked this run`,
    url: pageUrl(1),
  }));
  if (toEnrich.length === 0) return;
  console.log(`[gbtb] Fetching detail pages for ${toEnrich.length} events for price...`);
  const failed: Array<Omit<FetchFailure, "count">> = [];
  await mapWithConcurrency(toEnrich, DETAIL_CONCURRENCY, async (event) => {
    if (!event.source_url) return;
    const page = await fetchTextRecorded("gbtb", event.source_url, {
      record: (failure) => failed.push(failure),
    });
    const price = page.ok ? extractGbtbPrice(page.body) : null;
    if (price) {
      event.price_min = price.min;
      event.price_max = price.max;
      event.currency = price.currency;
    }
  });
  recordSweepFailures(failed, new Set(toEnrich.map((e) => e.source_url)).size);
}
