import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { MONTH_MAP } from "../lib/date-utils.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.onepa.gov.sg";
const API_URL = `${BASE_URL}/pacesapi/eventsearch/searchjson?events={KEYWORD}&aoi=&sort=new&pageSize=20&page={PAGE}`;

const KEYWORDS = ["event", "workshop", "concert", "fitness", "kids", "art"];
const MAX_PAGES_PER_KEYWORD = 3;


interface OnePAPrice {
  minPrice?: number;
  maxPrice?: number;
}

interface OnePAShare {
  image?: string;
  description?: string;
}

interface OnePAResult {
  eventId?: string;
  title?: string;
  outlet?: string;
  startDate?: string;
  sessionTime?: string;
  price?: OnePAPrice;
  productUrl?: string;
  share?: OnePAShare;
  totalVacancies?: number;
  availableVacancies?: number;
}

interface OnePAData {
  results?: OnePAResult[];
}

interface OnePAResponse {
  success?: boolean;
  message?: string | null;
  data?: OnePAData;
}

/**
 * Parse a OnePA date string. Handles:
 *   "DD MMM YYYY"                    → single date
 *   "DD MMM YYYY - DD MMM YYYY"      → date range (returns start date)
 * Returns null on failure.
 */
function parseOnePADate(raw: string): Date | null {
  const trimmed = raw.trim();
  // Handle date range: "01 Jan 2026 - 31 Dec 2026" → extract start date
  const rangeMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s*-/);
  const singleMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  const match = rangeMatch || singleMatch;
  if (!match) return null;
  const [, day, monStr, year] = match;
  const mon = MONTH_MAP[monStr.toLowerCase()];
  if (mon === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Parse end date from a OnePA date range "DD MMM YYYY - DD MMM YYYY".
 * Returns null if not a range.
 */
function parseOnePAEndDate(raw: string): Date | null {
  const match = raw.trim().match(/-\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (!match) return null;
  const [, day, monStr, year] = match;
  const mon = MONTH_MAP[monStr.toLowerCase()];
  if (mon === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Combine a date (Date object) and a time string "H:MM AM/PM" into an ISO timestamp.
 * Falls back to midnight UTC if parsing fails.
 */
function combineDateAndTime(date: Date, timeStr: string): string {
  // Extract start time from "2:30 PM - 3:45 PM" or "2:30 PM"
  const startPart = timeStr.split("-")[0].trim();
  const timeMatch = startPart.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!timeMatch) return date.toISOString();

  let hours = parseInt(timeMatch[1], 10);
  const minutes = parseInt(timeMatch[2], 10);
  const meridiem = timeMatch[3].toUpperCase();
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (meridiem === "PM" && hours !== 12) hours += 12;

  // Use the date's UTC components (which represent the SGT calendar date)
  // and combine with the parsed SGT time
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00+08:00`;
}

export async function scrapeOnePA(): Promise<{ found: number; created: number; updated: number }> {
  const seen = new Set<string>();
  const inserts: EventInsert[] = [];

  for (const keyword of KEYWORDS) {
    for (let page = 1; page <= MAX_PAGES_PER_KEYWORD; page++) {
      const url = API_URL.replace("{KEYWORD}", encodeURIComponent(keyword)).replace(
        "{PAGE}",
        String(page),
      );

      let data: OnePAResponse;
      try {
        const res = await fetch(url, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            Accept: "application/json, */*",
          },
        });
        if (!res.ok) {
          console.warn(`[onepa] HTTP ${res.status} for keyword="${keyword}" page=${page}`);
          break;
        }
        data = (await res.json()) as OnePAResponse;
      } catch (err) {
        console.error(`[onepa] Fetch error for keyword="${keyword}" page=${page}: ${err}`);
        break;
      }

      const results: OnePAResult[] = data?.data?.results ?? [];

      console.log(`[onepa] keyword="${keyword}" page=${page}: ${results.length} results`);

      if (results.length === 0) break;

      for (const item of results) {
        const eventId = item.eventId;
        if (!eventId || !item.title) continue;
        if (seen.has(eventId)) continue;
        seen.add(eventId);

        // Skip junk entries (facility rentals, test events, non-events)
        const titleLower = item.title.toLowerCase();
        if (titleLower.includes("not event") || titleLower.includes("facility rental") ||
            titleLower.includes("facility access") || titleLower.includes("test event")) {
          continue;
        }

        const title = item.title;
        const venueNote = item.outlet ? ` (${item.outlet})` : "";
        const rawDescription = item.share?.description ?? null;
        const description = rawDescription
          ? (rawDescription + venueNote).slice(0, 500)
          : venueNote || null;

        // Parse start date and combine with session time
        const startDateObj = item.startDate ? parseOnePADate(item.startDate) : null;
        let startTime: string;
        if (startDateObj) {
          startTime = item.sessionTime
            ? combineDateAndTime(startDateObj, item.sessionTime)
            : startDateObj.toISOString();
        } else {
          const fallbackDay = new Date();
          fallbackDay.setUTCHours(0, 0, 0, 0);
          startTime = fallbackDay.toISOString();
        }

        // end_time: use series end date + session end time
        let endTime: string | null = null;
        const endDateObj = item.startDate ? parseOnePAEndDate(item.startDate) : null;
        if (item.sessionTime) {
          const parts = item.sessionTime.split("-");
          if (parts.length === 2) {
            const endPart = parts[1].trim();
            const endMatch = endPart.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
            if (endMatch) {
              // Use series end date (if range) for end_time, otherwise start date
              const dateForEnd = endDateObj ?? startDateObj;
              if (dateForEnd) {
                endTime = combineDateAndTime(dateForEnd, endPart);
              }
            }
          }
        } else if (endDateObj) {
          // No session time but has end date — use midnight as marker
          endTime = endDateObj.toISOString();
        }

        const imageUrl = item.share?.image ?? null;
        const sourceUrl = item.productUrl
          ? item.productUrl.startsWith("http")
            ? item.productUrl
            : `${BASE_URL}${item.productUrl}`
          : null;

        // OnePA API always returns price=0 for everything, so we can't trust it.
        // Instead, detect free from title/description keywords.
        const textForFree = `${title} ${description ?? ""}`.toLowerCase();
        const isFree = /\bfree\b|\bno charge\b|\bcomplimentary\b|\bfoc\b/.test(textForFree)
          || textForFree.includes("free admission") || textForFree.includes("free event");

        inserts.push({
          title,
          description,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(title, description, isFree, "onepa"),
          is_free: isFree,
          is_sold_out: (item.availableVacancies ?? 1) === 0,
          ticket_url: sourceUrl,
          image_url: imageUrl,
          source: "onepa",
          raw_date_text: `${item.startDate ?? ""} ${item.sessionTime ?? ""}`.trim() || null,
          source_id: eventId,
          source_url: sourceUrl,
        } satisfies EventInsert);
      }

      // No more pages to fetch for this keyword
      if (results.length < 20) break;
    }
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
