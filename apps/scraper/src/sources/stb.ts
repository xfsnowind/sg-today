import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const PAGE_URL = "https://www.visitsingapore.com/whats-happening/all-happenings/";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

/** Decode HTML entities so the embedded JSON can be parsed. */
function decodeEntities(html: string): string {
  return html
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** Strip HTML tags from a string and collapse whitespace. */
function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

/**
 * Parse a Visit Singapore date string (format: "MM-DD-YYYY") to an ISO timestamp.
 */
function parseDate(raw: string): string | null {
  // Format: MM-DD-YYYY
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, mm, dd, yyyy] = match;
  const date = new Date(Date.UTC(parseInt(yyyy, 10), parseInt(mm, 10) - 1, parseInt(dd, 10)));
  return isNaN(date.getTime()) ? null : date.toISOString();
}

interface VisitSGCard {
  cardPillCategory?: string[];
  cardTitle_t?: string;
  cardDescription_t?: string;
  cardImageAltText_t?: string;
  cardImageUrl?: string;
  eventStartDate?: string;
  eventEndDate?: string;
  eventFormattedDate?: string;
  ctaUrl?: string;
  ctaLabel_t?: string;
  isTIH?: boolean;
}

/**
 * Extract all event card objects from the decoded HTML.
 *
 * The page embeds event data as JSON objects within the HTML. Each object
 * contains a `cardTitle_t` field. We locate each object by finding opening
 * braces that precede a `cardTitle_t` key.
 */
function extractCards(decoded: string): VisitSGCard[] {
  const cards: VisitSGCard[] = [];

  // Find every occurrence of `"cardTitle_t":` and walk backwards to the
  // matching `{` to extract the full JSON object.
  const marker = '"cardTitle_t":';
  let searchFrom = 0;

  while (true) {
    const markerIdx = decoded.indexOf(marker, searchFrom);
    if (markerIdx === -1) break;

    // Walk backwards from the marker to find the opening `{`
    let braceStart = -1;
    for (let i = markerIdx - 1; i >= 0; i--) {
      if (decoded[i] === "{") {
        braceStart = i;
        break;
      }
    }

    if (braceStart === -1) {
      searchFrom = markerIdx + marker.length;
      continue;
    }

    // Walk forwards from braceStart to find the matching closing `}`
    let depth = 0;
    let braceEnd = -1;
    for (let i = braceStart; i < decoded.length; i++) {
      if (decoded[i] === "{") depth++;
      else if (decoded[i] === "}") {
        depth--;
        if (depth === 0) {
          braceEnd = i;
          break;
        }
      }
    }

    if (braceEnd === -1) {
      searchFrom = markerIdx + marker.length;
      continue;
    }

    const jsonSlice = decoded.slice(braceStart, braceEnd + 1);
    try {
      const card = JSON.parse(jsonSlice) as VisitSGCard;
      if (card.cardTitle_t) {
        cards.push(card);
      }
    } catch {
      // malformed JSON slice — skip
    }

    searchFrom = braceEnd + 1;
  }

  return cards;
}

export async function scrapeVisitSG(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  let html: string;
  try {
    const res = await fetch(PAGE_URL, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      throw new Error(`[visitsg] HTTP ${res.status}`);
    }
    html = await res.text();
  } catch (err) {
    console.error(`[visitsg] Failed to fetch page: ${err}`);
    return { found: 0, created: 0, updated: 0 };
  }

  const decoded = decodeEntities(html);
  const cards = extractCards(decoded);
  console.log(`[visitsg] Found ${cards.length} event cards`);

  if (cards.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const inserts: EventInsert[] = cards
    .filter((card) => Boolean(card.cardTitle_t))
    .map((card) => {
      const title = card.cardTitle_t!;

      // Resolve image URL
      let imageUrl: string | null = card.cardImageUrl ?? null;
      if (imageUrl && imageUrl.startsWith("/")) {
        imageUrl = `https://www.visitsingapore.com${imageUrl}`;
      }

      // Parse dates
      const startIso = card.eventStartDate ? parseDate(card.eventStartDate) : null;
      const endIso = card.eventEndDate ? parseDate(card.eventEndDate) : null;
      const startTime = startIso ?? new Date().toISOString();

      // Strip HTML from description
      const rawDescription = card.cardDescription_t ?? "";
      const description = rawDescription ? stripTags(rawDescription).slice(0, 500) : null;

      // Source URL / ticket URL
      const ctaUrl = card.ctaUrl ?? null;
      const sourceUrl = ctaUrl;
      const ticketUrl = ctaUrl;

      // Source ID: prefer ctaUrl path, fall back to title
      const sourceId = toSourceId(ctaUrl ?? title);

      // Extra context for categorization: pill category + title + description
      const pillCategories = (card.cardPillCategory ?? []).join(" ");
      const categoryHint = `${pillCategories} ${title}`;

      return {
        title,
        description,
        start_time: startTime,
        end_time: endIso ?? null,
        category: categorizeEvent(categoryHint, description),
        is_free: false,
        is_sold_out: false,
        ticket_url: ticketUrl,
        image_url: imageUrl,
        source: "visitsg",
        raw_date_text: null,        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert;
    });

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
