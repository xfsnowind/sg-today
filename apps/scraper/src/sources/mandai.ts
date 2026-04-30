import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { parseMandaiDate } from "../lib/handlers/mandai.js";
import { isLikelyMandaiEvent } from "../lib/handlers/mandai-filter.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { EventInsert } from "@sg-today/types";

const EVENTS_URL = "https://www.mandai.com/en/discover-mandai/events.html";
const BASE_URL = "https://www.mandai.com";

const BROWSER_HEADERS = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

export interface MandaiCard {
  title?: string;
  dateLabels?: string | string[];
  image?: { src?: string; alt?: string } | string;
  ctaLink?: string;
  shortDescription?: string;
  description?: string;
}

export interface MandaiProps {
  cardList?: MandaiCard[];
  items?: MandaiCard[];
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function extractImageUrl(image: MandaiCard["image"]): string | null {
  if (!image) return null;
  let raw: string | null = null;
  if (typeof image === "string") raw = image;
  else if (typeof image === "object" && image.src) raw = image.src;
  if (!raw) return null;
  if (raw.startsWith("http")) return raw;
  if (raw.startsWith("/")) return `${BASE_URL}${raw}`;
  return null;
}

/**
 * Decode the HTML entities Mandai's CMS uses inside data-props.
 *
 * In addition to the named entities `&quot;`/`&amp;`/`&#39;`, the live site
 * emits `&#34;` (numeric form of `"`) and other numeric character references.
 * Generic `&#NN;` decoding lets future numeric entities work without churn.
 * `&amp;` is decoded last so a double-encoded `&amp;quot;` round-trips
 * correctly without leaving a stray `&quot;`.
 */
function decodeDataProps(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

export function parseDataProps(html: string): MandaiCard[] {
  // Look for data-props attribute on any div
  const dataPropsMatch = html.match(/data-props="([^"]+)"/);
  if (!dataPropsMatch) {
    // Try single-quoted variant
    const singleQuotedMatch = html.match(/data-props='([^']+)'/);
    if (!singleQuotedMatch) return [];
    try {
      const props = JSON.parse(decodeDataProps(singleQuotedMatch[1])) as MandaiProps;
      return props.cardList ?? props.items ?? [];
    } catch {
      return [];
    }
  }

  try {
    const props = JSON.parse(decodeDataProps(dataPropsMatch[1])) as MandaiProps;
    return props.cardList ?? props.items ?? [];
  } catch {
    return [];
  }
}

export async function scrapeMandai(): Promise<{ found: number; created: number; updated: number }> {
  let html: string;

  try {
    const res = await fetch(EVENTS_URL, { headers: BROWSER_HEADERS });

    if (res.status === 403 || res.status === 429) {
      console.warn(`[mandai] HTTP ${res.status} (likely Cloudflare protected) — skipping`);
      return { found: 0, created: 0, updated: 0 };
    }

    if (!res.ok) {
      console.warn(`[mandai] HTTP ${res.status} — skipping`);
      return { found: 0, created: 0, updated: 0 };
    }

    html = await res.text();
  } catch (err) {
    console.error(`[mandai] Fetch error: ${err}`);
    return { found: 0, created: 0, updated: 0 };
  }

  if (!html || html.length < 500) {
    console.warn("[mandai] Empty or too-short response — skipping");
    return { found: 0, created: 0, updated: 0 };
  }

  const cards = parseDataProps(html);

  if (cards.length === 0) {
    console.warn("[mandai] No cardList found in data-props — page may be JS-rendered");
    return { found: 0, created: 0, updated: 0 };
  }

  console.log(`[mandai] Found ${cards.length} cards`);

  const inserts: EventInsert[] = [];

  for (const card of cards) {
    const decision = isLikelyMandaiEvent(card);
    if (!decision.ok) continue;

    const title = card.title?.trim();
    if (!title) continue;

    const sourceId = slugify(title);
    const description =
      (card.shortDescription ?? card.description ?? "")
        .replace(/<[^>]+>/g, " ")
        .trim()
        .slice(0, 500) || null;

    const imageUrl = extractImageUrl(card.image);
    const ctaLink = card.ctaLink ?? null;
    const sourceUrl = ctaLink
      ? ctaLink.startsWith("http")
        ? ctaLink
        : `${BASE_URL}${ctaLink.startsWith("/") ? "" : "/"}${ctaLink}`
      : EVENTS_URL;

    const startTime = parseMandaiDate(card.dateLabels);

    inserts.push({
      title,
      description,
      start_time: startTime,
      end_time: null,
      category: categorizeEvent(title, description),
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "mandai",
      source_id: sourceId,
      source_url: sourceUrl,
      ...(decision.review ? { review_status: decision.review } : {}),
    } satisfies EventInsert);
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
