import { categorizeEvent } from "../lib/categorize.js";
import { politeFetch } from "../lib/fetch.js";
import { upsertEvents } from "../lib/upsert.js";
import { persistPendingOccurrences } from "../lib/persist-occurrences.js";
import { parseMandaiDateLabels } from "../lib/handlers/mandai.js";
import { isLikelyMandaiEvent } from "../lib/handlers/mandai-filter.js";
import { extractMandaiPrice } from "../lib/handlers/mandai-price.js";
import { extractPriceProse } from "../lib/price-prose.js";
import { tryPricePatterns } from "../lib/price-runner.js";
import { applyPriceAutoFix } from "../lib/inline-autofix.js";
import { hydratePriceAskState } from "../lib/price-ask-state.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/map-with-concurrency.js";
import { resolveMandaiSourceUrl } from "../lib/handlers/mandai-source-url.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { ScraperEvent } from "@sg-today/types";

const EVENTS_URL = "https://www.mandai.com/en/discover-mandai/events.html";
const BASE_URL = "https://www.mandai.com";

/**
 * Issue #6 / PR 6a — for events still missing price after the hardcoded
 * `extractMandaiPrice` path, try learned patterns from `price_patterns`,
 * then hand the snippet to `applyPriceAutoFix` (DeepSeek runs during
 * the scrape, subject to throttle + scrape-session dedup) instead of
 * writing `raw_price_text` and waiting for the 5:00 SGT cron.
 *
 * Exported so the focused unit test in
 * `tests/sources/mandai-price-fallback.test.ts` can drive it directly,
 * mirroring `enrichPriceFromPatterns` in `stb.ts`.
 */
export async function enrichMandaiPriceFromPatterns(inserts: ScraperEvent[]): Promise<void> {
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining priceless card.
  const priceTargets = inserts.flatMap((ev) => {
    if (ev.price_min != null || ev.is_free || !ev.description) return [];
    const prose = extractPriceProse(ev.description);
    return prose ? [{ ev, prose }] : [];
  });

  // See the same call in stb.ts: these events were just built from the source
  // page, so the "already asked" stamp only exists in the DB and has to be
  // loaded before applyPriceAutoFix can act on it.
  await hydratePriceAskState(
    "mandai",
    priceTargets.map(({ ev }) => ev),
  );

  await mapWithConcurrency(priceTargets, DEEPSEEK_CONCURRENCY, async ({ ev, prose }) => {
    const learned = await tryPricePatterns("mandai", prose);
    if (learned) {
      ev.price_min = learned.min;
      ev.price_max = learned.max;
      ev.currency = learned.currency;
      if (learned.isFree) ev.is_free = true;
    } else {
      await applyPriceAutoFix(ev, "mandai", prose);
    }
  });
}

const BROWSER_HEADERS = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

export interface MandaiCard {
  title?: string;
  dateLabels?: string | string[];
  timeLabels?: string[];
  image?: { src?: string; alt?: string } | string;
  ctaLink?: string | null;
  shortDescription?: string;
  description?: string;
  filterTagPropertiesList?: Array<{ name?: string; title?: string }>;
  locationLabels?: string[];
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
    const res = await politeFetch(EVENTS_URL, { headers: BROWSER_HEADERS });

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

  const inserts: ScraperEvent[] = [];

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
    const sourceUrl = resolveMandaiSourceUrl(card);

    const dateResult = parseMandaiDateLabels(card.dateLabels, card.timeLabels);
    if (!dateResult) continue;

    const priceResult = extractMandaiPrice(description);

    inserts.push({
      title,
      description,
      start_time: dateResult.start_time,
      end_time: dateResult.end_time,
      is_recurring: dateResult.is_recurring,
      raw_date_text: dateResult.raw_date_text,
      category: categorizeEvent(title, description),
      price_min: priceResult?.price_min ?? null,
      price_max: priceResult?.price_max ?? null,
      currency: "SGD",
      is_free: priceResult?.is_free ?? false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "mandai",
      source_id: sourceId,
      source_url: sourceUrl,
      ...(decision.review ? { review_status: decision.review } : {}),
      ...(dateResult.occurrences ? { _pendingOccurrences: dateResult.occurrences } : {}),
    } satisfies ScraperEvent);
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  await enrichMandaiPriceFromPatterns(inserts);

  const { created, updated } = await upsertEvents(inserts);

  // Fault-isolated per-event occurrence persistence (round-4 M3). The prior
  // bare loop let one upsertOccurrences throw abort every LATER event's
  // occurrences in the batch — silently dropping recurring rows until the next
  // slow-group run. The shared helper wraps each event in try/catch.
  await persistPendingOccurrences("mandai", inserts);

  return { found: inserts.length, created, updated };
}
