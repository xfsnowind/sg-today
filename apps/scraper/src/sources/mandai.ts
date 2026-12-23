import { categorizeEvent } from "../lib/category/categorize.js";
import { fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { reportAbandonedRows } from "../lib/store/abandoned-rows.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { parseMandaiDateLabels } from "../lib/handlers/mandai.js";
import { isLikelyMandaiEvent } from "../lib/handlers/mandai-filter.js";
import { extractMandaiPrice } from "../lib/handlers/mandai-price.js";
import { extractPriceProse } from "../lib/price/price-prose.js";
import { tryPricePatterns } from "../lib/price/price-runner.js";
import { applyPriceAutoFix } from "../lib/autofix/inline-autofix.js";
import { hydratePriceAskState } from "../lib/price/price-ask-state.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { resolveMandaiSourceUrl } from "../lib/handlers/mandai-source-url.js";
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
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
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

/** Strip tags, decode entities and collapse whitespace out of an HTML chunk. */
function htmlToText(chunk: string): string {
  return (
    decodeDataProps(
      chunk
        // Block-level boundaries become spaces so "<p>a</p><p>b</p>" != "ab".
        .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, ""),
    )
      // NBSP + zero-width space: the CMS prefixes several descriptions with
      // U+00A0 / U+200B, which `\s` does not fully cover and which would
      // otherwise leak into `raw_date_text` and the description.
      .replace(/[\u00a0\u200b]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Pull the inner text of the first `.card-item__info-<kind>` block. */
function infoField(card: string, kind: string): string | null {
  // `[^"]*` after the kind name: the description block carries an extra
  // utility class (`card-item__info-description body-text3`), so anchoring on
  // a closing quote right after `${kind}` silently missed it.
  const m = card.match(
    new RegExp(`class="card-item__info-${kind}[^"]*"[^>]*>([\\s\\S]*?)<\\/div>`, "i"),
  );
  if (!m) return null;
  // Each block starts with an <i> icon plus a `<span class="sr-only">Label:</span>`
  // prefix; drop that prefix so the caller gets just the value.
  const text = htmlToText(m[1]).replace(/^(?:Location|Date|Time)\s*:\s*/i, "");
  return text || null;
}

/**
 * Parse Mandai's server-rendered AEM `directorylisting` card markup.
 *
 * ADDITIVE path (2026-08-24). Mandai's CMS stopped emitting the card payload
 * as a JSON `data-props` blob and now server-renders each event as
 * `<div class="card-item" data-sort-title="…">` markup. This function maps
 * that markup back onto the SAME `MandaiCard` shape `parseDataProps` produced,
 * so every downstream handler (`parseMandaiDateLabels`, `extractMandaiPrice`,
 * `isLikelyMandaiEvent`, `resolveMandaiSourceUrl`) is reused untouched.
 *
 * All events are present in the initial HTML — the `.pagination-container` is
 * rendered empty and populated client-side from the cards already in the DOM,
 * so there is no follow-up request to make.
 */
export function parseMandaiHtmlCards(html: string): MandaiCard[] {
  const cards: MandaiCard[] = [];

  // Split on the card boundary rather than matching a balanced-div regex:
  // each `.card-item` contains nested divs, which a lazy `[\s\S]*?</div>`
  // would truncate at the first inner close tag.
  //
  // `li` ADDED 2026-11-07: from 2026-10-22 the CMS renders each card as
  // `<li class="card-item">` inside a `<ul>`; the `div` form is the 2026-08
  // template and stays so a revert needs no code change.
  const chunks = html.split(/(?=<(?:div|li)[^>]*class="card-item\b)/i).slice(1);

  for (const chunk of chunks) {
    const titleAttr = chunk.match(/data-sort-title="([^"]*)"/);
    const titleTag = chunk.match(/class="card-item__title"[^>]*>([\s\S]*?)<\/p>/i);
    const title = titleAttr
      ? decodeDataProps(titleAttr[1]).trim()
      : htmlToText(titleTag?.[1] ?? "");
    if (!title) continue;

    const imgMatch = chunk.match(/class="card-item__image"[^>]*>[\s\S]*?<img\b([^>]*)>/i);
    let image: MandaiCard["image"];
    if (imgMatch) {
      const src = imgMatch[1].match(/\bsrc="([^"]*)"/);
      const alt = imgMatch[1].match(/\balt="([^"]*)"/);
      if (src) {
        image = {
          src: decodeDataProps(src[1]).trim(),
          alt: alt ? decodeDataProps(alt[1]).trim() : "",
        };
      }
    }

    const linkMatch = chunk.match(
      /class="card-item__info-link"[^>]*>[\s\S]*?<a\b[^>]*href="([^"]*)"/i,
    );
    const ctaLink = linkMatch ? decodeDataProps(linkMatch[1]).trim() : null;

    // `data-filter-tags` is a pipe-joined list of the same human-readable tag
    // titles the old `filterTagPropertiesList[].title` carried, which is what
    // resolveMandaiSourceUrl's TAG_LANDING map keys on.
    const tagsAttr = chunk.match(/data-filter-tags="([^"]*)"/);
    const tagTitles = tagsAttr
      ? decodeDataProps(tagsAttr[1])
          .split("|")
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
      : [];

    const location = infoField(chunk, "location");
    const dateLabels = infoField(chunk, "date");
    const timeLabel = infoField(chunk, "time");
    const description = infoField(chunk, "description");

    cards.push({
      title,
      ...(dateLabels ? { dateLabels } : {}),
      ...(timeLabel ? { timeLabels: [timeLabel] } : {}),
      ...(image ? { image } : {}),
      ctaLink,
      ...(description ? { shortDescription: description } : {}),
      ...(tagTitles.length > 0
        ? { filterTagPropertiesList: tagTitles.map((t) => ({ name: t, title: t })) }
        : {}),
      ...(location ? { locationLabels: [location] } : {}),
    });
  }

  return cards;
}

export type MandaiCardSource = "data-props" | "html-cards" | "none";

export interface MandaiParseResult {
  cards: MandaiCard[];
  /** Which extraction path produced `cards` — surfaced in logs + the digest. */
  source: MandaiCardSource;
  /**
   * True when the page looked substantial but NEITHER path found cards, i.e.
   * the template changed under us. This is the guard against the original bug:
   * a shape break must never be reported as a legitimate "no events today".
   */
  parseFailed: boolean;
}

/**
 * Try the JSON blob first (pre-2026-07 template, still honoured so a revert
 * needs no code change), then the server-rendered markup.
 */
export function parseMandaiCards(html: string): MandaiParseResult {
  const fromProps = parseDataProps(html);
  if (fromProps.length > 0) {
    return { cards: fromProps, source: "data-props", parseFailed: false };
  }

  const fromHtml = parseMandaiHtmlCards(html);
  if (fromHtml.length > 0) {
    return { cards: fromHtml, source: "html-cards", parseFailed: false };
  }

  return { cards: [], source: "none", parseFailed: true };
}

/** The refusals of bot protection. */
const isBotBlock = (status: number | undefined) => status === 403 || status === 429;

/**
 * Name the cards this run did not write, because their date label cannot be read
 * (#594). A new card has no stored row that would show it. More than half of the
 * cards is no typo, so that escalates, by the rule visitsg has.
 */
function reportUndatedCards(undated: string[], total: number): void {
  if (undated.length === 0) return;
  const formatChanged = undated.length * 2 > total;
  const detail =
    `${undated.length} of ${total} cards have no readable date label, ` +
    (formatChanged
      ? "more than half, so the date format likely changed and this run did not write them"
      : "so this run did not write them");
  const sample = undated.join("; ").slice(0, 300);
  console.error(`[mandai] ${detail}: ${sample}`);
  recordStructureWarning({
    source: "mandai",
    selector: "date label",
    detail,
    url: EVENTS_URL,
    sample,
    ...(formatChanged ? {} : { kind: "unwritten" as const }),
  });
}

export async function scrapeMandai(): Promise<{ found: number; created: number; updated: number }> {
  const page = await fetchTextRecorded("mandai", EVENTS_URL, {
    headers: BROWSER_HEADERS,
    // Bot protection: no throw, so the run is not marked failed. But it is
    // recorded, because a persistent block (heritage's CloudFront 403 to CI,
    // 41 days) otherwise reads as "0 events". Like every non-404 listing
    // refusal it escalates the digest subject the day it happens;
    // health-history marks it NEW or N days running so a one-off can be told
    // from a block. Every other failure throws below, which fails the run.
    record: (failure) => {
      if (isBotBlock(failure.status)) recordListingFailure(failure);
    },
  });
  if (!page.ok) {
    if (isBotBlock(page.status)) {
      console.warn(`[mandai] HTTP ${page.status} (likely Cloudflare protected) — skipping`);
      return { found: 0, created: 0, updated: 0 };
    }
    if (page.status) throw new Error(`[mandai] HTTP ${page.status} fetching the events listing`);
    // A swallowed network error is indistinguishable from "no events".
    throw page.cause instanceof Error
      ? page.cause
      : new Error(`[mandai] Fetch error: ${page.error}`);
  }
  const html = page.body;

  if (!html || html.length < 500) {
    throw new Error(`[mandai] Empty or too-short listing response (${html?.length ?? 0} bytes)`);
  }

  const parsed = parseMandaiCards(html);

  if (parsed.parseFailed) {
    // THROW, do not return {found: 0}. Returning zero here is precisely the
    // bug this replaces: the 2026-07 template swap made both extraction paths
    // come up empty and the scraper reported `status: success, found: 0` for
    // 39 days. A listing page of this size with no parseable card is a broken
    // parser, never a Mandai with nothing on — so it must fail loudly and let
    // `runScraper` record the error for the digest.
    throw new Error(
      `[mandai] Listing parse failed: ${html.length} bytes fetched but neither ` +
        `data-props JSON nor .card-item markup yielded any card — the page template likely changed`,
    );
  }

  const cards = parsed.cards;
  console.log(`[mandai] Found ${cards.length} cards (via ${parsed.source})`);

  const inserts: ScraperEvent[] = [];
  // Every card the listing names, taken before the filters below: a card
  // dropped for an unreadable date label is still listed, not a slug change.
  const listed = new Set<string>();
  const undated: string[] = [];

  for (const card of cards) {
    if (card.title?.trim()) listed.add(slugify(card.title.trim()));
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
    if (!dateResult) {
      undated.push(`${title}: ${JSON.stringify([card.dateLabels].flat()[0] ?? "")}`);
      continue;
    }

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

  reportUndatedCards(undated, undated.length + inserts.length);
  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  await enrichMandaiPriceFromPatterns(inserts);

  // Fault-isolated per-event occurrence persistence (round-4 M3). The prior
  // bare loop let one upsertOccurrences throw abort every LATER event's
  // occurrences in the batch — silently dropping recurring rows until the next
  // slow-group run. The shared helper wraps each event in try/catch.
  const { created, updated } = await upsertEvents(inserts, {
    afterWrite: (written) => persistPendingOccurrences("mandai", written),
  });

  // One page holds the whole listing, so every card was seen. A listed card
  // that yielded no event is watched, not abandoned (#419).
  const written = new Set(inserts.map((e) => e.source_id));
  const unwritten = new Set([...listed].filter((id) => !written.has(id)));
  await reportAbandonedRows("mandai", listed, undefined, unwritten);

  return { found: inserts.length, created, updated };
}
