import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import { extractDateTime, scheduleToISO } from "../lib/date-handler.js";
import { parseDateRange } from "../lib/handlers/gbtb.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { supabase } from "../lib/supabase.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.gardensbythebay.com.sg";
const API_URL = `${BASE_URL}/en/things-to-do/calendar-of-events/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p{PAGE}.op.and.json?limit=20`;
const MAX_PAGES = 5;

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

  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = API_URL.replace("{PAGE}", String(page));
    let data: GBTBResponse;

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json, */*",
        },
      });
      if (!res.ok) {
        console.warn(`[gbtb] HTTP ${res.status} on page ${page}`);
        break;
      }
      data = (await res.json()) as GBTBResponse;
    } catch (err) {
      console.error(`[gbtb] Fetch error on page ${page}: ${err}`);
      break;
    }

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

      // Try extractDateTime first (DB rules → shared parsers → source handler)
      const extracted = await extractDateTime(infoText, "gbtb");
      const fromPipeline = extracted ? scheduleToISO(extracted) : null;

      let resolvedStartTime: string;
      let resolvedEndTime: string | null;

      if (fromPipeline) {
        // Pipeline returned date+time — use it directly
        [resolvedStartTime, resolvedEndTime] = fromPipeline;
      } else {
        // Fallback: date-only parsing via parseDateRange
        const [startTime, endTime] = parseDateRange(infoText);
        resolvedStartTime = startTime;
        resolvedEndTime = endTime;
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

      inserts.push({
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
      } satisfies EventInsert);
    }

    // Stop if we've reached the last page
    if (
      results.length === 0 ||
      (data.totalPages !== undefined && page >= data.totalPages) ||
      (data.currentPageNum !== undefined &&
        data.totalPages !== undefined &&
        data.currentPageNum >= data.totalPages)
    ) {
      break;
    }
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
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

      const parsed = parseOccurrenceText(scheduleText, scheduleText);
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays && parsed.startDate && parsed.endDate) {
        // GBTB fix: if parser returned only 2 weekdays from date-range prefix
        // (e.g., "Fri, 24 Apr - Sun, 17 May" → [5, 0]) but the event is actually
        // daily (no "Every" keyword), use all 7 days instead
        const hasEveryKeyword = /every/i.test(scheduleText);
        const weekdays = hasEveryKeyword ? parsed.weekdays : [0, 1, 2, 3, 4, 5, 6];
        const occs = generateOccurrences({
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          weekdays,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      } else if (parsed?.startTime && event.start_time && event.end_time) {
        // Daily exhibitions with time but no date range from parser:
        // "Ongoing\n9.00am - 9.00pm" or "Daily\n7.45pm & 8.45pm"
        // Generate daily occurrences using event's own start/end date range
        const startDate = new Date(event.start_time).toISOString().slice(0, 10);
        const endDate = new Date(event.end_time).toISOString().slice(0, 10);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          startTime: parsed.startTime,
          endTime: parsed.endTime,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  const { created, updated } = await upsertEvents(inserts);

  // Persist occurrences for recurring events
  for (const ev of inserts) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "gbtb")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) {
        await upsertOccurrences(data.id, pending);
      }
    }
  }

  return { found: inserts.length, created, updated };
}
