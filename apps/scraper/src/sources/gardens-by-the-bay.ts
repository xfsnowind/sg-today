import { DateTime } from "luxon";
import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { recordFetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { parseDateRangeDetailed } from "../lib/handlers/gbtb.js";
import { extractGbtbPrice } from "../lib/handlers/gbtb-price.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
} from "../lib/occurrences/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { applyDateAutoFix } from "../lib/autofix/inline-autofix.js";
import { reportAbandonedRows } from "../lib/store/abandoned-rows.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { supabase } from "../lib/store/supabase.js";
import { SGT, sgtDate, toUtcIso } from "../lib/dates/sgt-time.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.gardensbythebay.com.sg";
const API_URL = `${BASE_URL}/en/things-to-do/calendar-of-events/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p{PAGE}.op.and.json?limit=20`;
const MAX_PAGES = 5;
// Detail-page enrichment for price extraction. The list API doesn't expose
// price; the prose ("Admission From $12", "Activity Fee $15") only lives on
// the detail page. Cap covers GBTB's typical upcoming window with headroom.
const DETAIL_FETCH_BATCH = 5;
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

/**
 * Extract a URL slug from a GBTB page path like
 * "/en/things-to-do/calendar-of-events/sakura.html".
 */
export function slugFromUrl(url: string): string {
  return (
    url
      .replace(/\.html$/, "")
      .split("/")
      .filter(Boolean)
      .pop() ?? url.replace(/[^a-z0-9]+/gi, "-").slice(0, 80)
  );
}

export async function scrapeGBTB(): Promise<{ found: number; created: number; updated: number }> {
  const inserts: ScraperEvent[] = [];
  // Events whose ad-hoc parseDateRange fallback fired; their DeepSeek autofix is
  // deferred until after pagination so it runs with bounded parallelism instead
  // of blocking the parse loop one event at a time.
  const autoFixTargets: ScraperEvent[] = [];
  // How far the walk got against upstream's own page count: the abandoned-row
  // check runs only when it reached the end (PR #194 review).
  let pagesRead = 0;
  let totalPages: number | null = null;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = API_URL.replace("{PAGE}", String(page));
    let data: GBTBResponse;

    try {
      const res = await politeFetch(url, {
        headers: {
          "User-Agent": SGTODAY_UA,
          Accept: "application/json, */*",
        },
      });
      if (!res.ok) {
        console.warn(`[gbtb] HTTP ${res.status} on page ${page}`);
        recordListingFailure({ source: "gbtb", url, status: res.status });
        break;
      }
      data = (await res.json()) as GBTBResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Body.json() throws SyntaxError only when the body arrived but is not
      // JSON (a WAF or maintenance page): a parse break, not an access failure.
      if (err instanceof SyntaxError) {
        console.error(`[gbtb] Page ${page} answered 200 with a body that is not JSON: ${message}`);
        recordStructureWarning({
          source: "gbtb",
          selector: "calendar-of-events JSON",
          detail: "listing answered 200 with a body that is not JSON",
          url,
          sample: message,
        });
        break;
      }
      console.error(`[gbtb] Fetch error on page ${page}: ${message}`);
      recordFetchFailure({ source: "gbtb", url, error: message });
      break;
    }

    pagesRead = page;
    if (data.totalPages !== undefined) totalPages = data.totalPages;

    // Prefer items (has detail/date) over searchResults (fallback)
    const results = data.items?.length ? data.items : (data.searchResults ?? []);
    console.log(
      `[gbtb] Page ${page}: ${results.length} items (source: ${data.items?.length ? "items" : "searchResults"})`,
    );

    for (const item of results) {
      if (!item.title) continue;

      const title = item.title;
      const description = item.note?.slice(0, 500) ?? null;

      // Parse date and time from `info` HTML field
      // info format: <span class="gbb-event">Fri, 13 Mar - Wed, 15 Apr 2026</span>
      //              <span class="gbb-hours">9.00am - 9.00pm</span>
      //              <span class="gbb-location">Flower Dome</span>
      const infoText = (item.info ?? "").replace(/<[^>]+>/g, " ").trim();

      // Detect single-edge "Until X" phrasing first — the pipeline's date
      // parsers can't tell that there's no real start, so they happily
      // return today + extracted time and we'd overwrite the historical
      // start on every re-scrape.
      const detailed = parseDateRangeDetailed(infoText);

      let resolvedStartTime: string;
      let resolvedEndTime: string | null;
      // PR 4 of inline-autofix-removal: flip when the scraper takes the
      // ad-hoc parseDateRange fallback so we know to call applyDateAutoFix
      // below. applyDateAutoFix runs inline before upsertEvents (in
      // lib/autofix/inline-autofix.ts) — DeepSeek runs during the scrape, subject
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
        const extracted = await extractDateTime(infoText, "gbtb");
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

      const event: EventInsert = {
        title,
        description,
        start_time: resolvedStartTime,
        end_time: resolvedEndTime,
        category: categorizeEvent(title, description),
        is_free:
          /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${infoText} ${description ?? ""}`) ||
          /\b(rhapsody|hiit|borealis|sustainability|nature.*tour|autism)\b/i.test(title),
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "gbtb",
        raw_date_text: infoText || null,
        source_id: sourceId,
        source_url: sourceUrl,
      };
      // Deferred: the DeepSeek call is fanned out after pagination completes so
      // one 5-minute timeout can't stall the rest of the parse loop (and the
      // remaining pages behind it).
      if (needsAutoFix) {
        autoFixTargets.push(event);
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
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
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
  // labelled fee on the page just stay null (not all events have prices).
  const toEnrich = inserts.filter((e) => !e.is_free && e.source_url).slice(0, MAX_DETAIL_FETCHES);
  if (toEnrich.length > 0) {
    console.log(`[gbtb] Fetching detail pages for ${toEnrich.length} events for price...`);
    for (let i = 0; i < toEnrich.length; i += DETAIL_FETCH_BATCH) {
      const batch = toEnrich.slice(i, i + DETAIL_FETCH_BATCH);
      await Promise.allSettled(
        batch.map(async (event) => {
          if (!event.source_url) return;
          try {
            const res = await politeFetch(event.source_url, {
              headers: { "User-Agent": SGTODAY_UA },
            });
            if (!res.ok) return;
            const html = await res.text();
            const price = extractGbtbPrice(html);
            if (price) {
              event.price_min = price.min;
              event.price_max = price.max;
              event.currency = price.currency;
            }
          } catch {
            // ignore individual fetch failures
          }
        }),
      );
    }
  }

  // Generate occurrences for recurring events
  for (const event of inserts) {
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
          const occs = generateOccurrences({
            startDate,
            endDate,
            weekdays,
            startTime: extractTimeFromISO(event.start_time) ?? undefined,
            endTime: extractTimeFromISO(event.end_time) ?? undefined,
          });
          if (occs.length > 0) {
            event._pendingOccurrences = occs;
          }
        }
      }
    }
  }

  // Fault-isolated per-event occurrence persistence via the shared helper
  // (round-4 L4 — replaces a hand-rolled copy of the same try/catch loop).
  const { created, updated } = await upsertEvents(inserts, {
    afterWrite: (written) => persistPendingOccurrences("gbtb", written),
  });

  await reportAbandonedRows("gbtb", new Set(inserts.map((e) => e.source_id)), {
    read: pagesRead,
    total: totalPages,
    unit: "pages",
  });

  return { found: inserts.length, created, updated };
}
