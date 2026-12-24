import { DateTime } from "luxon";
import { fetchJsonRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { reportPageCap, withinBudget } from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { FREE_WORD_RE } from "../lib/handlers/_price-base.js";
import { handle, parseDateRangeDetailed, showsAhead } from "../lib/handlers/gbtb.js";
import { extractGbtbPrice } from "../lib/handlers/gbtb-price.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import { generateOccurrences, lastSessionDate } from "../lib/occurrences/occurrence-generator.js";
import { buildPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { supabase } from "../lib/store/supabase.js";
import { SGT, sgtDate, toUtcIso } from "../lib/dates/sgt-time.js";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.gardensbythebay.com.sg";
const API_URL = `${BASE_URL}/en/things-to-do/calendar-of-events/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p{PAGE}.op.and.json?limit=20`;
/** A guard, not a sample: the calendar had 2 pages on 2026-12-20. */
const MAX_PAGES = 5;
// Detail-page enrichment for price extraction. The list API doesn't expose
// price; the prose ("Admission From $12", "Activity Fee $15") only lives on
// the detail page. Cap covers GBTB's typical upcoming window with headroom.
const DETAIL_CONCURRENCY = 5;
const MAX_DETAIL_FETCHES = 100;

interface GBTBItem {
  title?: string;
  detail?: string;
  info?: string; // HTML with date, hours, location spans
  imagePath16x9?: string;
  imagePath1x1?: string;
  image?: string;
  url?: string;
  note?: string;
  categoryLabel?: string;
}

interface GBTBResponse {
  items?: GBTBItem[];
  searchResults?: GBTBItem[];
  totalPages?: number;
  currentPageNum?: number;
  resultTotal?: number;
}

// parseDateRange imported from lib/handlers/gbtb.ts

/** The date, the hours and the place of an event, without the HTML around them. */
function infoTextOf(item: GBTBItem): string {
  // info format: <span class="gbb-event">Fri, 13 Mar - Wed, 15 Apr 2026</span>
  //              <span class="gbb-hours">9.00am - 9.00pm</span>
  //              <span class="gbb-location">Flower Dome</span>
  return (
    (item.info ?? "")
      .replace(/<[^>]+>/g, " ")
      // No date pattern reads a non-breaking space (#620).
      .replace(/&nbsp;|\u00a0/g, " ")
      .trim()
  );
}

/**
 * Extract a URL slug from a GBTB page path like
 * "/en/things-to-do/calendar-of-events/sakura.html".
 */
function slugFromUrl(url: string): string {
  return (
    url
      .replace(/\.html$/, "")
      .split("/")
      .filter(Boolean)
      .pop() ?? url.replace(/[^a-z0-9]+/gi, "-").slice(0, 80)
  );
}

export const scrapeGBTB = defineSource({
  source: "gbtb",
  listing: "complete",
  collect: collectGBTB,
});

async function collectGBTB(): Promise<Collected | null> {
  const inserts: ScraperEvent[] = [];
  // Events whose ad-hoc parseDateRange fallback fired; their DeepSeek autofix is
  // deferred until after pagination so it runs with bounded parallelism instead
  // of blocking the parse loop one event at a time.
  const autoFixTargets: ScraperEvent[] = [];
  // Those among them whose own day is not on the calendar (#598).
  const undated = new Set<ScraperEvent>();
  const listed: GBTBItem[] = [];
  // Those of `searchResults`, read because `items` was gone. They may have no date text.
  const searchOnly: GBTBItem[] = [];
  const unwritten = new Set<string>();
  // How far the walk got against upstream's own page count: the abandoned-row
  // check runs only when it reached the end (PR #194 review).
  let pagesRead = 0;
  let totalPages: number | null = null;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = API_URL.replace("{PAGE}", String(page));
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
      break;
    }
    const data = listing.body;

    // No empty answer of the site has been recorded, so a first page that states
    // a total of zero may leave both lists out.
    const statesNoEvents = page === 1 && (data?.totalPages === 0 || data?.resultTotal === 0);
    if (!Array.isArray(data?.items) && !statesNoEvents) {
      const hasFallback = Array.isArray(data?.searchResults);
      const detail = hasFallback
        ? "listing answered 200 without items, so searchResults was read"
        : "listing answered 200 with neither items nor searchResults";
      console.error(`[gbtb] Page ${page}: ${detail}`);
      recordStructureWarning({ source: "gbtb", selector: "items", detail, url });
      if (!hasFallback) break;
    }

    pagesRead = page;
    if (data.totalPages !== undefined) totalPages = data.totalPages;

    // Prefer items (has detail/date) over searchResults (fallback)
    const results = data.items?.length ? data.items : (data.searchResults ?? []);
    console.log(
      `[gbtb] Page ${page}: ${results.length} items (source: ${data.items?.length ? "items" : "searchResults"})`,
    );

    listed.push(...results);
    if (!data.items) searchOnly.push(...results);
    for (const item of results) {
      const title = item.title;
      const description = item.note?.slice(0, 500) ?? null;

      const infoText = infoTextOf(item);
      // Without a date text it was written on today's date, and moved on with every run (#710).
      if (!title || !infoText) {
        if (item.url) unwritten.add(slugFromUrl(item.url));
        continue;
      }

      // Detect single-edge "Until X" phrasing first — the pipeline's date
      // parsers can't tell that there's no real start, so they happily
      // return today + extracted time and we'd overwrite the historical
      // start on every re-scrape.
      const detailed = parseDateRangeDetailed(infoText, title);

      let resolvedStartTime: string;
      let resolvedEndTime: string | null;
      // PR 4 of inline-autofix-removal: flip when the scraper takes the
      // ad-hoc parseDateRange fallback so we know to call applyDateAutoFix
      // below. applyDateAutoFix runs inline before upsertEvents (in
      // lib/autofix/date-backstop.ts) — DeepSeek runs during the scrape, subject
      // to throttle + scrape-session dedup, so the row lands in DB with
      // its corrected start_time/end_time on the same scrape tick.
      let needsAutoFix = false;

      if (detailed.kind === "until" && detailed.end) {
        // Long-running exhibition page after it has opened. Preserve any
        // historical start_time in DB; if no row exists yet, collapse to
        // the end-date so re-scrapes stay idempotent.
        const sourceId = item.url
          ? slugFromUrl(item.url)
          : (item.title ?? "")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .slice(0, 80);
        const { data: existing, error } = await supabase
          .from("events")
          .select("start_time")
          .eq("source", "gbtb")
          .eq("source_id", sourceId)
          .maybeSingle();
        // #95 — a failed read is not "no row": falling through to the end date
        // wrote it over the real start, and every later run kept it. supabase-js
        // returns the error instead of throwing, so fail the run before any write.
        if (error) {
          throw new Error(
            `[gbtb] reading the stored start_time of ${sourceId} failed: ${error.message}`,
          );
        }
        resolvedStartTime = existing?.start_time ?? detailed.end;
        resolvedEndTime = detailed.end;
      } else {
        // Try extractDateTime (DB rules → shared parsers → source handler).
        const extracted = detailed.settled
          ? handle(infoText)
          : await extractDateTime(infoText, "gbtb");
        const fromPipeline = extracted ? scheduleToISO(extracted) : null;

        if (fromPipeline) {
          [resolvedStartTime, resolvedEndTime] = fromPipeline;
        } else {
          // A day the gbtb parser cannot read ("Sat, 13 Mar"): hold the row on
          // today's SGT date with no time (SGT midnight) until applyDateAutoFix
          // answers. The parser's own fallback is UTC midnight of that date,
          // which is 08:00 SGT.
          resolvedStartTime =
            detailed.kind === "fallback"
              ? toUtcIso(DateTime.now().setZone(SGT).startOf("day"))
              : detailed.start;
          resolvedEndTime = detailed.end;
          needsAutoFix = true;
        }
      }

      const imageUrl = item.imagePath16x9
        ? `${BASE_URL}${item.imagePath16x9}`
        : item.imagePath1x1
          ? `${BASE_URL}${item.imagePath1x1}`
          : item.image
            ? item.image.startsWith("http")
              ? item.image
              : `${BASE_URL}${item.image}`
            : null;

      const sourceUrl = item.url ? `${BASE_URL}${item.url}` : null;
      const sourceId = item.url
        ? slugFromUrl(item.url)
        : title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .slice(0, 80);

      const event: ScraperEvent = {
        title,
        description,
        start_time: resolvedStartTime,
        end_time: resolvedEndTime,
        is_free:
          FREE_WORD_RE.test(`${infoText} ${description ?? ""}`) ||
          /\b(rhapsody|hiit|borealis|sustainability|nature.*tour|autism)\b/i.test(title),
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "gbtb",
        raw_date_text: infoText || null,
        source_id: sourceId,
        source_url: sourceUrl,
        ...(detailed.weekdays && showsAhead(infoText, detailed.weekdays)),
      };
      // Deferred: the DeepSeek call is fanned out after pagination completes so
      // one 5-minute timeout can't stall the rest of the parse loop (and the
      // remaining pages behind it).
      if (needsAutoFix) {
        autoFixTargets.push(event);
        if (detailed.settled) undated.add(event);
      }
      inserts.push(event);
    }

    // Stop if we've reached the last page
    if (
      results.length === 0 ||
      (data.totalPages !== undefined && page >= data.totalPages) ||
      (data.currentPageNum !== undefined &&
        data.totalPages !== undefined &&
        data.currentPageNum >= data.totalPages)
    ) {
      // A 200 with no items before the last page (a WAF or maintenance
      // answer) is a gap in the listing, not its end.
      if (results.length === 0 && totalPages !== null && page < totalPages) {
        recordStructureWarning({
          source: "gbtb",
          selector: "calendar-of-events JSON items",
          detail: `page ${page} of ${totalPages} came back empty, before the listing's last page`,
          url,
        });
      }
      break;
    }
    if (page === MAX_PAGES) {
      const firstPage = API_URL.replace("{PAGE}", "1");
      reportPageCap({ source: "gbtb", url: firstPage, read: page, total: totalPages });
    }
  }

  reportMissingFields({
    source: "gbtb",
    list: "items",
    url: API_URL.replace("{PAGE}", "1"),
    events: listed,
    fields: { title: (e) => e.title, info: (e) => infoTextOf(e) || searchOnly.includes(e) },
    nameOf: (e) => e.title ?? e.url,
  });

  if (inserts.length === 0 && unwritten.size === 0) {
    return null;
  }

  // Bounded parallelism for the deferred date autofixes. Runs before detail
  // enrichment and upsert, so the corrected start_time/end_time still land on
  // this same scrape tick — the ordering the original in-loop call guaranteed.
  if (autoFixTargets.length > 0) {
    await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, (event) =>
      applyDateAutoFix(event, "gbtb"),
    );
  }

  // Detail-page enrichment for price. GBTB's API doesn't expose ticket fees,
  // so we fetch each event's detail HTML and look for labelled fee prose
  // ("Admission From $12", "Activity Fee $15", etc.). Free events keep their
  // is_free=true from the existing keyword regex; non-free events with no
  // labelled fee on the page just stay null (not all events have prices). A page
  // that fails to load is recorded through `recordSweepFailures`, so a block
  // reaches the digest (#574).
  const unpriced = inserts.filter((e) => !e.is_free && e.source_url);
  const toEnrich = withinBudget(unpriced, MAX_DETAIL_FETCHES, (listed) => ({
    source: "gbtb",
    selector: "event pages (MAX_DETAIL_FETCHES)",
    detail:
      `read ${MAX_DETAIL_FETCHES} of ${listed} event pages, so the prices of the other ` +
      `${listed - MAX_DETAIL_FETCHES} are not checked this run`,
    url: API_URL.replace("{PAGE}", "1"),
  }));
  if (toEnrich.length > 0) {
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

  // Generate occurrences for recurring events
  for (const event of inserts) {
    if (event._pendingOccurrences) continue; // a week without an end
    // Its first session would be today, where the row waits for the backstop.
    if (undated.has(event) && event.review_status !== "auto_resolved") continue;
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

      const parsed = parseOccurrenceText(scheduleText, scheduleText, "gbtb");
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.startTime || parsed?.weekdays) {
        // Determine date range and weekdays
        const hasEveryKeyword = /every/i.test(scheduleText);
        const startDate = parsed.startDate ?? sgtDate(event.start_time);
        // A session past midnight ends the day after the last night (#399). An
        // end without a clock time is midnight of the last day itself.
        let lastDay = startDate;
        if (event.end_time) {
          lastDay = parsed.endTime
            ? lastSessionDate(event.start_time, event.end_time)
            : sgtDate(event.end_time);
        }
        const endDate = parsed.endDate ?? lastDay;
        const weekdays = hasEveryKeyword
          ? (parsed.weekdays ?? [0, 1, 2, 3, 4, 5, 6])
          : [0, 1, 2, 3, 4, 5, 6];
        const startTime = parsed.startTime;
        const endTime = parsed.endTime;

        // Generate occurrences for the date range.
        // When time is available, use explicitDates so every occurrence has the time.
        // When time is missing, use weekday-based generation (frontend extracts time from parent).
        if (startTime) {
          // Let generateOccurrences expand the weekday range. This produces the
          // same { date, start_time, end_time } rows as the previous manual
          // explicitDates loop (weekday filter + fixed start/end time), but it
          // applies the MAX_SPAN_DAYS cap — the old manual loop was unbounded and
          // a mis-parsed far-future endDate expanded into tens of thousands of
          // rows, silently bypassing the occurrence cap (H4).
          const occs = generateOccurrences({
            startDate,
            endDate,
            weekdays,
            startTime,
            endTime,
            slots: parsed.slots,
          });
          if (occs.length > 0) {
            event._pendingOccurrences = occs;
          }
        } else {
          const occs = buildPendingOccurrences(event, { startDate, endDate, weekdays });
          if (occs) event._pendingOccurrences = occs;
        }
      }
    }
  }

  return {
    events: inserts,
    unwritten,
    coverage: { read: pagesRead, total: totalPages, unit: "pages" },
  };
}
