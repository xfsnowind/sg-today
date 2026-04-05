import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.nationalgallery.sg";
const API_URL = `${BASE_URL}/content/nationalgallerysg/sg/en/whats-on/jcr:content/root/main/container/listing.ngs.json?category=all&page={PAGE}`;
const PAGE_SIZE = 20; // approximate — server decides actual count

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

interface NGSItem {
  title?: string;
  description?: string;
  date?: string;
  time?: string;
  imgUrl?: string;
  categories?: string[];
  redirectUrl?: string;
}

interface NGSResponse {
  events?: NGSItem[];
  activities?: NGSItem[];
  total?: number;
}

/**
 * Parse a National Gallery date string.
 *
 * Patterns handled:
 *   "Now till 23 Aug 2026"          → start = now,        end = 23 Aug 2026
 *   "1 Apr – 23 Aug 2026"           → start = 1 Apr 2026, end = 23 Aug 2026
 *   "23 Aug 2026"                   → start = 23 Aug 2026, end = null
 *   "23 Aug – 25 Aug 2026"          → start = 23 Aug 2026, end = 25 Aug 2026
 */
function parseDateString(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const nowIso = today.toISOString();

  const normalised = raw.replace(/–/g, "-").trim();

  // "Now till DD Mon YYYY" or "Now - DD Mon YYYY"
  const nowTillMatch = normalised.match(
    /^now\s+(?:till|to|-)\s+(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/i,
  );
  if (nowTillMatch) {
    const [, day, monStr, year] = nowTillMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const end = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(end.getTime())) return [nowIso, end.toISOString()];
    }
    return [nowIso, null];
  }

  // "DD Mon [YYYY] - DD Mon YYYY"  (end year always present)
  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/,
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

  // Single date "DD Mon YYYY"
  const singleMatch = normalised.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (singleMatch) {
    const [, day, monStr, year] = singleMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const date = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(date.getTime())) return [date.toISOString(), null];
    }
  }

  return [nowIso, null];
}

/** Derive a source_id slug from a URL or title. */
function slugFromRedirectUrl(url: string, fallback: string): string {
  try {
    const pathname = new URL(url).pathname;
    const slug = pathname.split("/").filter(Boolean).pop();
    if (slug) return slug.slice(0, 120);
  } catch {
    // not a valid URL
  }
  return fallback
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export async function scrapeNatGallery(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const inserts: EventInsert[] = [];
  const seen = new Set<string>();
  let page = 1;

  while (true) {
    const url = API_URL.replace("{PAGE}", String(page));
    let data: NGSResponse;

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json, */*",
        },
      });
      if (!res.ok) {
        console.warn(`[natgallery] HTTP ${res.status} on page ${page}`);
        break;
      }
      data = (await res.json()) as NGSResponse;
    } catch (err) {
      console.error(`[natgallery] Fetch error on page ${page}: ${err}`);
      break;
    }

    const items: NGSItem[] = [...(data.events ?? []), ...(data.activities ?? [])];
    console.log(
      `[natgallery] Page ${page}: ${items.length} items (total reported: ${data.total ?? "?"})`,
    );

    if (items.length === 0) break;

    for (const item of items) {
      if (!item.title) continue;

      const title = item.title;
      const description = item.description?.slice(0, 500) ?? null;

      const missingDateFallback = new Date();
      missingDateFallback.setUTCHours(0, 0, 0, 0);
      const [startTime, endTime] = item.date
        ? parseDateString(item.date)
        : [missingDateFallback.toISOString(), null];

      const imageUrl = item.imgUrl
        ? item.imgUrl.startsWith("http")
          ? item.imgUrl
          : `${BASE_URL}${item.imgUrl}`
        : null;

      const sourceUrl = item.redirectUrl ?? null;
      const sourceId = slugFromRedirectUrl(sourceUrl ?? "", title);

      if (seen.has(sourceId)) continue;
      seen.add(sourceId);

      // Category: prefer first element of categories array, augmented by categorizeEvent
      const categoryHint = (item.categories?.[0] ?? "") + " " + title;

      inserts.push({
        title,
        description,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(categoryHint, description),
        is_free: /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${title} ${description ?? ""}`),
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "natgallery",
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert);
    }

    // Stop if we fetched fewer items than a full page, or exceeded total
    const total = data.total ?? 0;
    if (items.length < PAGE_SIZE || inserts.length >= total) break;

    page++;
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
