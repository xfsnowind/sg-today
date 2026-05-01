import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { stripHtmlTags } from "../lib/html-utils.js";
import { parseDate } from "../lib/handlers/stb.js";
import { parseEsplanadeDate } from "../lib/handlers/esplanade-event.js";
import { extractEventJsonLd } from "../lib/jsonld-extractor.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { EventInsert } from "@sg-today/types";

const PAGE_URL = "https://www.visitsingapore.com/whats-happening/all-happenings/";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

/** Decode HTML entities so the embedded JSON can be parsed. */
export function decodeEntities(html: string): string {
  return html
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const stripTags = stripHtmlTags;

const FREE_TEXT_RE =
  /\bfree\b|\bcomplimentary\b|\bno charge\b|\bfoc\b|\bfree admission\b|\bfree entry\b|\bfree event\b/i;
const FREE_PILL_RE = /^(free programmes?|free events?)$/i;
const PRICE_TEXT_RE = /\b(?:S\$|SGD|US\$|USD|\$)\s?\d/i;

/**
 * VisitSG cards have no structured price field — many "Free programmes",
 * heritage open houses and community walks are wrongly tagged paid by default.
 * Detect free admission from pill categories ("Free programmes"), title, and
 * description keywords. Bail out if the same text mentions a concrete price
 * to avoid false positives like "Free shipping with $50 ticket".
 */
export function isVisitSgFree(card: {
  cardTitle_t?: string;
  cardDescription_t?: string;
  cardPillCategory?: string[];
}): boolean {
  const pills = card.cardPillCategory ?? [];
  if (pills.some((p) => FREE_PILL_RE.test(p.trim()))) return true;
  const title = card.cardTitle_t ?? "";
  const desc = stripHtmlTags(card.cardDescription_t ?? "");
  const combined = `${title} ${desc}`;
  if (PRICE_TEXT_RE.test(combined)) return false;
  return FREE_TEXT_RE.test(combined);
}

/**
 * Build a deterministic source_id slug from the event URL or title.
 */
export function toSourceId(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\/[^/]+/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export interface VisitSGCard {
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
export function extractCards(decoded: string): VisitSGCard[] {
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

      const isFree = isVisitSgFree(card);

      return {
        title,
        description,
        start_time: startTime,
        end_time: endIso ?? null,
        category: categorizeEvent(categoryHint, description, isFree, "visitsg"),
        is_free: isFree,
        is_sold_out: false,
        ticket_url: ticketUrl,
        image_url: imageUrl,
        source: "visitsg",
        raw_date_text: null,
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert;
    });

  await enrichFromVenueJsonLd(inserts);

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}

const ESPLANADE_URL_RE = /^https?:\/\/(www\.)?esplanade\.com\//i;
const ENRICH_FETCH_LIMIT = 50;
const ENRICH_FETCH_TIMEOUT_MS = 10_000;

/**
 * VisitSG's API often returns the editorial "feature window" rather than the
 * actual event run for events that link out to third-party venues. When the
 * ctaUrl points to a venue with reliable schema.org JSON-LD (currently:
 * Esplanade), refetch and override start_time/end_time with the source-of-truth
 * dates from the venue page. Capped at ENRICH_FETCH_LIMIT per run.
 */
export async function enrichFromVenueJsonLd(
  inserts: EventInsert[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  let count = 0;
  for (const ev of inserts) {
    if (count >= ENRICH_FETCH_LIMIT) break;
    if (!ev.source_url || !ESPLANADE_URL_RE.test(ev.source_url)) continue;
    const fetchUrl = ev.source_url.split("?")[0];
    try {
      const res = await fetchFn(fetchUrl, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(ENRICH_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const ld = extractEventJsonLd(html);
      if (!ld) continue;
      const newStart = parseEsplanadeDate(ld.startDate);
      const newEnd = parseEsplanadeDate(ld.endDate);
      if (newStart) ev.start_time = newStart;
      if (newEnd) ev.end_time = newEnd;
      if (newStart || newEnd) count++;
    } catch {
      // best-effort enrichment — skip on any failure
    }
  }
  if (count > 0) {
    console.log(`[visitsg] Enriched ${count} venue events from JSON-LD`);
  }
  return count;
}
