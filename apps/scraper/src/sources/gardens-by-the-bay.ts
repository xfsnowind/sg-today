import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.gardensbythebay.com.sg";
const API_URL = `${BASE_URL}/en/things-to-do/calendar-of-events/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p{PAGE}.op.and.json?limit=20`;
const MAX_PAGES = 5;

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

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

/**
 * Parse a GBTB date range string like "Fri, 13 Mar - Wed, 15 Apr 2026".
 * Returns [startIso, endIso]. Falls back to current date on failure.
 */
function parseDateRange(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const now = today.toISOString();

  // Normalise: "Fri, 13 Mar - Wed, 15 Apr 2026"
  const rangeMatch = raw.match(
    /(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?\s*[-–]\s*(?:\w+,\s*)?(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, startDay, startMonStr, startYearMaybe, endDay, endMonStr, endYear] = rangeMatch;
    const endYearNum = parseInt(endYear, 10);
    const startYearNum = startYearMaybe ? parseInt(startYearMaybe, 10) : endYearNum;
    const startMon = MONTH_MAP[startMonStr.toLowerCase()];
    const endMon = MONTH_MAP[endMonStr.toLowerCase()];
    if (startMon !== undefined && endMon !== undefined) {
      const start = new Date(Date.UTC(startYearNum, startMon, parseInt(startDay, 10)));
      const end = new Date(Date.UTC(endYearNum, endMon, parseInt(endDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Single date: "13 Mar 2026" or "Fri, 13 Mar 2026"
  const singleMatch = raw.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, monStr, year] = singleMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const date = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(date.getTime())) {
        return [date.toISOString(), null];
      }
    }
  }

  return [now, null];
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

export async function scrapeGBTB(): Promise<{ found: number; created: number; updated: number }> {
  const inserts: EventInsert[] = [];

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
      const [startTime, endTime] = parseDateRange(infoText);

      // Extract opening hours from info (e.g. "9.00am" or "10:00am")
      const hoursMatch = infoText.match(/(\d{1,2})[.:](\d{2})\s*(am|pm)/i);
      let resolvedStartTime = startTime;
      if (hoursMatch) {
        let hours = parseInt(hoursMatch[1], 10);
        const minutes = parseInt(hoursMatch[2], 10);
        const meridiem = hoursMatch[3].toLowerCase();
        if (meridiem === "pm" && hours !== 12) hours += 12;
        if (meridiem === "am" && hours === 12) hours = 0;
        const d = new Date(startTime);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        resolvedStartTime = `${yyyy}-${mm}-${dd}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00+08:00`;
      }

      // Extract closing time for end_time (e.g. "9.00pm" from "9.00am - 9.00pm")
      // Combine the series end DATE with the daily closing TIME
      const closingMatch = infoText.match(/(\d{1,2})[.:](\d{2})\s*(am|pm)\s*[-–]\s*(\d{1,2})[.:](\d{2})\s*(am|pm)/i);
      let resolvedEndTime = endTime;
      if (closingMatch && endTime) {
        let closeHours = parseInt(closingMatch[4], 10);
        const closeMinutes = parseInt(closingMatch[5], 10);
        const closeMeridiem = closingMatch[6].toLowerCase();
        if (closeMeridiem === "pm" && closeHours !== 12) closeHours += 12;
        if (closeMeridiem === "am" && closeHours === 12) closeHours = 0;
        // Use the series end date (not today) + daily closing time
        const endDateObj = new Date(endTime);
        const yyyy = endDateObj.getUTCFullYear();
        const mm = String(endDateObj.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(endDateObj.getUTCDate()).padStart(2, "0");
        resolvedEndTime = `${yyyy}-${mm}-${dd}T${String(closeHours).padStart(2, "0")}:${String(closeMinutes).padStart(2, "0")}:00+08:00`;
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
        is_free: /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${infoText} ${description ?? ""}`)
          || /\b(rhapsody|hiit|borealis|sustainability|nature.*tour|autism)\b/i.test(title),
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "gbtb",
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

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
