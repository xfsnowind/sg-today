import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const EVENTS_URL = "https://www.mandai.com/en/discover-mandai/events.html";
const BASE_URL = "https://www.mandai.com";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

interface MandaiCard {
  title?: string;
  dateLabels?: string | string[];
  image?: { src?: string; alt?: string } | string;
  ctaLink?: string;
  shortDescription?: string;
  description?: string;
}

interface MandaiProps {
  cardList?: MandaiCard[];
  items?: MandaiCard[];
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function extractImageUrl(image: MandaiCard["image"]): string | null {
  if (!image) return null;
  if (typeof image === "string") return image;
  if (typeof image === "object" && image.src) return image.src;
  return null;
}

function parseMandaiDate(dateLabels: string | string[] | undefined): string {
  if (!dateLabels) return new Date().toISOString();

  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label) return new Date().toISOString();

  // Try to parse date strings like "1 April 2026", "April 2026", "1 Apr 2026"
  try {
    const d = new Date(label);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch {
    // ignore
  }

  // Try to extract a date-like string
  const dateMatch = label.match(/(\d{1,2}\s+\w+\s+\d{4})/);
  if (dateMatch) {
    try {
      const d = new Date(dateMatch[1]);
      if (!isNaN(d.getTime())) return d.toISOString();
    } catch {
      // ignore
    }
  }

  return new Date().toISOString();
}

function parseDataProps(html: string): MandaiCard[] {
  // Look for data-props attribute on any div
  const dataPropsMatch = html.match(/data-props="([^"]+)"/);
  if (!dataPropsMatch) {
    // Try single-quoted variant
    const singleQuotedMatch = html.match(/data-props='([^']+)'/);
    if (!singleQuotedMatch) return [];
    try {
      const decoded = singleQuotedMatch[1]
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&")
        .replace(/&#39;/g, "'");
      const props = JSON.parse(decoded) as MandaiProps;
      return props.cardList ?? props.items ?? [];
    } catch {
      return [];
    }
  }

  try {
    const decoded = dataPropsMatch[1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&#39;/g, "'");
    const props = JSON.parse(decoded) as MandaiProps;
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
      : null;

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
    } satisfies EventInsert);
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
