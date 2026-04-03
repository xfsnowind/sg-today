import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const BASE_URL = "https://www.visitsingapore.com/whats-happening/all-happenings/";
const MAX_PAGES = 3;

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

const MONTH_MAP: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

/**
 * Parse a Visit Singapore date range string into ISO start/end timestamps.
 *
 * Formats handled:
 *   "05 SEP '25 - 07 JUN '26"  => different months/years
 *   "11 - 12 APR '26"          => same month and year, different days
 */
function parseDateRange(raw: string): { start_time: string; end_time: string | null } {
  const text = raw.trim().toUpperCase();

  // Format: "DD MMM 'YY - DD MMM 'YY"
  const fullRangeRe =
    /(\d{1,2})\s+([A-Z]{3})\s+'(\d{2})\s*[-\u2013]\s*(\d{1,2})\s+([A-Z]{3})\s+'(\d{2})/;
  const fullMatch = text.match(fullRangeRe);
  if (fullMatch) {
    const [, sd, sm, sy, ed, em, ey] = fullMatch;
    const startYear = 2000 + parseInt(sy, 10);
    const endYear = 2000 + parseInt(ey, 10);
    const startDate = new Date(
      Date.UTC(startYear, MONTH_MAP[sm] ?? 0, parseInt(sd, 10))
    );
    const endDate = new Date(
      Date.UTC(endYear, MONTH_MAP[em] ?? 0, parseInt(ed, 10))
    );
    return {
      start_time: startDate.toISOString(),
      end_time: endDate.toISOString(),
    };
  }

  // Format: "DD - DD MMM 'YY"
  const sameMonthRe = /(\d{1,2})\s*[-\u2013]\s*(\d{1,2})\s+([A-Z]{3})\s+'(\d{2})/;
  const sameMonthMatch = text.match(sameMonthRe);
  if (sameMonthMatch) {
    const [, sd, ed, mon, yr] = sameMonthMatch;
    const year = 2000 + parseInt(yr, 10);
    const month = MONTH_MAP[mon] ?? 0;
    const startDate = new Date(Date.UTC(year, month, parseInt(sd, 10)));
    const endDate = new Date(Date.UTC(year, month, parseInt(ed, 10)));
    return {
      start_time: startDate.toISOString(),
      end_time: endDate.toISOString(),
    };
  }

  // Single date: "DD MMM 'YY"
  const singleRe = /(\d{1,2})\s+([A-Z]{3})\s+'(\d{2})/;
  const singleMatch = text.match(singleRe);
  if (singleMatch) {
    const [, d, mon, yr] = singleMatch;
    const year = 2000 + parseInt(yr, 10);
    const date = new Date(Date.UTC(year, MONTH_MAP[mon] ?? 0, parseInt(d, 10)));
    return { start_time: date.toISOString(), end_time: null };
  }

  // Fallback: current time
  return { start_time: new Date().toISOString(), end_time: null };
}

/**
 * Build a deterministic source_id slug from the event URL or title.
 */
function toSourceId(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\/[^/]+/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

interface RawEvent {
  title: string;
  dateRange: string;
  description: string;
  imageUrl: string | null;
  sourceUrl: string;
}

/**
 * Extract event cards from raw HTML.
 *
 * The page renders cards roughly as:
 *   <a href="URL" ...>
 *     <img src="IMAGE_URL" ...>
 *     ...DATE_TEXT...
 *     <h4>TITLE</h4>
 *     ...DESCRIPTION...
 *   </a>
 */
function extractEvents(html: string): RawEvent[] {
  const events: RawEvent[] = [];

  // Isolate each event card - anchor blocks that contain an h4.
  const cardRe = /<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let cardMatch: RegExpExecArray | null;

  while ((cardMatch = cardRe.exec(html)) !== null) {
    const href = cardMatch[1];
    const body = cardMatch[2];

    // Must contain an h4 to be an event card
    const h4Match = body.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    if (!h4Match) continue;

    const title = h4Match[1].replace(/<[^>]+>/g, "").trim();
    if (!title) continue;

    // Image URL from first <img src="...">
    const imgMatch = body.match(/<img[^>]+src=["']([^"']+)["']/i);
    const imageUrl = imgMatch ? imgMatch[1] : null;

    // Strip all tags from body and search for date-like text
    const stripped = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    // Match date range patterns
    const dateRe =
      /\b(\d{1,2}\s+[A-Za-z]{3}\s+'?\d{2}\s*[-\u2013]\s*\d{1,2}\s+[A-Za-z]{3}\s+'?\d{2}|\d{1,2}\s*[-\u2013]\s*\d{1,2}\s+[A-Za-z]{3}\s+'?\d{2}|\d{1,2}\s+[A-Za-z]{3}\s+'?\d{2})\b/i;
    const dateMatch = stripped.match(dateRe);
    const dateRange = dateMatch ? dateMatch[1] : "";

    // Description: text after the h4, stripped
    const afterH4 = body.slice(body.indexOf("</h4>") + 5);
    const description = afterH4
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);

    // Resolve relative hrefs
    let sourceUrl = href;
    if (href.startsWith("/")) {
      sourceUrl = `https://www.visitsingapore.com${href}`;
    } else if (!href.startsWith("http")) {
      sourceUrl = `https://www.visitsingapore.com/${href}`;
    }

    events.push({ title, dateRange, description, imageUrl, sourceUrl });
  }

  return events;
}

async function fetchPage(pageNum: number): Promise<string> {
  const url =
    pageNum === 1 ? BASE_URL : `${BASE_URL}?page=${pageNum}`;

  const res = await fetch(url, { headers: BROWSER_HEADERS });
  if (!res.ok) {
    throw new Error(`[visitsg] HTTP ${res.status} for page ${pageNum}`);
  }
  return res.text();
}

export async function scrapeVisitSG(): Promise<{ found: number; created: number; updated: number }> {
  const allRaw: RawEvent[] = [];

  for (let page = 1; page <= MAX_PAGES; page++) {
    let html: string;
    try {
      html = await fetchPage(page);
    } catch (err) {
      console.warn(`[visitsg] Failed to fetch page ${page}: ${err}`);
      break;
    }

    const pageEvents = extractEvents(html);
    console.log(`[visitsg] Page ${page}: found ${pageEvents.length} events`);

    if (pageEvents.length === 0) {
      break;
    }

    allRaw.push(...pageEvents);
  }

  const inserts: EventInsert[] = allRaw.map((raw) => {
    const { start_time, end_time } = parseDateRange(raw.dateRange);
    const sourceId = toSourceId(raw.sourceUrl || raw.title);

    return {
      title: raw.title,
      description: raw.description || null,
      start_time,
      end_time,
      category: categorizeEvent(raw.title, raw.description),
      is_free: false,
      is_sold_out: false,
      ticket_url: raw.sourceUrl || null,
      image_url: raw.imageUrl || null,
      source: "visitsg",
      source_id: sourceId,
      source_url: raw.sourceUrl || null,
    };
  });

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
