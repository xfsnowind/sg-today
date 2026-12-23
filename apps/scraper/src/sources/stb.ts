import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import {
  type FetchFailure,
  recordFetchFailure,
  recordSweepFailures,
} from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { reportAbandonedRows } from "../lib/store/abandoned-rows.js";
import { ID_CHUNK } from "../lib/store/ended-rows.js";
import { supabase } from "../lib/store/supabase.js";
import { stripHtmlTags } from "../lib/fetch/html-utils.js";
import { MAX_REASONABLE_PRICE } from "../lib/handlers/_price-base.js";
import { parseDate } from "../lib/handlers/stb.js";
import { parseEsplanadeDate } from "../lib/handlers/esplanade-event.js";
import { extractEventJsonLd } from "../lib/jsonld/jsonld-extractor.js";
import { looksLikePlaceholderInstant } from "../lib/jsonld/jsonld-event-safe.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";
import { extractPriceProse } from "../lib/price/price-prose.js";
import { tryPricePatterns } from "../lib/price/price-runner.js";
import { applyPriceAutoFix } from "../lib/autofix/inline-autofix.js";
import { hydratePriceAskState } from "../lib/price/price-ask-state.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";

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

// #478 — "free-roaming VR" and "free-flow drinks" say nothing about the ticket.
const FREE_TEXT_RE =
  /\bfree\b(?!-)|\bfree-(?:admission|entry|event|of-charge|to-(?:attend|enter|visit|join))\b|\bcomplimentary\b|\bno charge\b|\bfoc\b/i;
/**
 * "free and ticketed programmes": some are free, so the event is not. "Admission
 * is free and ticketed", "a free and ticketed event" and "ticketed and free of
 * charge" say that all of it is.
 */
const PARTLY_FREE_RE =
  /(?<!\b(?:is|are|be)\s+)(?:\bfree\s*(?:and|&(?:amp;)?)\s*(?:ticketed|paid)\b(?!\s+event\b)|\b(?:ticketed|paid)\s*(?:and|&(?:amp;)?)\s*free\b(?!\s+(?:of charge|to|admission|entry)\b))/gi;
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
  return FREE_TEXT_RE.test(combined.replace(PARTLY_FREE_RE, ""));
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

/**
 * Build a deterministic source_id slug from the event URL's path, or from the
 * title. A path with no ASCII letter or digit (a home page, `/活动/`) names
 * nothing, so its id names the site (#263). Every other id is the bare path
 * slug its row is stored under: a changed id writes a second row and leaves
 * the stored one behind.
 */
export function toSourceId(value: string): string {
  const afterSite = value.replace(/https?:\/\/[^/?#]+/i, "");
  const [path] = afterSite.split(/[?#]/);
  return slugify(path) ? slugify(afterSite) : siteSourceId(value);
}

/** The slug of a link's site and path, the same with and without `www.`. */
function siteSourceId(value: string): string {
  return slugify(value.replace(/^\s*https?:\/\/(?:www\.)?/i, ""));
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

/** Every card object on the listing page carries this key. */
const CARD_MARKER = '"cardTitle_t":';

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
  const marker = CARD_MARKER;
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
    const res = await politeFetch(PAGE_URL, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      console.error(`[visitsg] HTTP ${res.status} fetching ${PAGE_URL}`);
      recordListingFailure({ source: "visitsg", url: PAGE_URL, status: res.status });
      return { found: 0, created: 0, updated: 0 };
    }
    html = await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[visitsg] Failed to fetch page: ${message}`);
    recordFetchFailure({ source: "visitsg", url: PAGE_URL, error: message });
    return { found: 0, created: 0, updated: 0 };
  }

  const decoded = decodeEntities(html);
  const cards = extractCards(decoded);
  const listed = decoded.split(CARD_MARKER).length - 1;
  console.log(`[visitsg] Found ${cards.length} event cards`);

  // The all-happenings page always lists events, so a 200 with no readable
  // card is a broken page or a redesign, never a quiet day (CLAUDE.md rule 1).
  if (cards.length === 0) {
    throw new Error(
      `[visitsg] 0 of ${listed} cards read from a ${html.length}-byte listing: ` +
        `expected JSON card objects keyed ${CARD_MARKER}`,
    );
  }

  // A card with no readable start is not written: stored at scrape time, it
  // showed as starting today on every run (#264). One that links to a venue
  // page is read from that page first, and kept if the page dates it.
  const ids = cardSourceIds(cards, await storedCards(cards.map(linkOf)));
  const built = cards.map((card, i) => ({ card, id: ids[i], event: cardToEvent(card, ids[i]) }));
  await enrichFromVenueJsonLd(built.flatMap(({ event }) => (event ? [event] : [])));
  const inserts = built.flatMap(({ event }) => (event?.start_time ? [event] : []));
  const undated = built.filter(({ event }) => !event?.start_time);
  reportUndatedCards(
    undated.map(({ card }) => card),
    cards.length,
  );
  reportUnreadableEnds(
    built.flatMap(({ card, event }) =>
      event?.start_time && hasUnreadableEnd(card) && event.end_time === cardEnd(card) ? [card] : [],
    ),
    cards.length,
  );

  await enrichPriceFromPatterns(inserts);

  const { created, updated } = await upsertEvents(inserts);
  // One page holds the whole listing, but a card whose JSON did not parse has
  // no id we can read, so its row would read as abandoned. An undated card is
  // still listed, so its stored row is not a slug change but an unwritten one,
  // which the digest names with its stored date.
  const written = new Set(inserts.map((e) => e.source_id));
  const unwritten = new Set(undated.map(({ id }) => id).filter((id) => !written.has(id)));
  await reportAbandonedRows(
    "visitsg",
    new Set([...written, ...unwritten]),
    { read: cards.length, total: listed, unit: "cards" },
    unwritten,
  );
  return { found: inserts.length, created, updated };
}

/**
 * The event a card describes, or null when it has no readable start and no
 * venue page to read one from. A card left to its venue page has an empty
 * `start_time` until `enrichFromVenueJsonLd` fills it.
 */
function cardToEvent(card: VisitSGCard, sourceId: string): ScraperEvent | null {
  const startTime = card.eventStartDate ? parseDate(card.eventStartDate) : null;
  const ctaUrl = card.ctaUrl ?? null;
  if (!startTime && !(ctaUrl && venueOf(ctaUrl))) return null;
  const title = card.cardTitle_t!;

  // Resolve image URL
  let imageUrl: string | null = card.cardImageUrl ?? null;
  if (imageUrl && imageUrl.startsWith("/")) {
    imageUrl = `https://www.visitsingapore.com${imageUrl}`;
  }

  const endIso = cardEnd(card);

  // Strip HTML from description
  const rawDescription = card.cardDescription_t ?? "";
  const description = rawDescription ? stripTags(rawDescription).slice(0, 500) : null;

  // Extra context for categorization: pill category + title + description
  const pillCategories = (card.cardPillCategory ?? []).join(" ");
  const categoryHint = `${pillCategories} ${title}`;

  const isFree = isVisitSgFree(card);

  return {
    title,
    description,
    start_time: startTime ?? "",
    end_time: endIso ?? null,
    category: categorizeEvent(categoryHint, description, isFree, "visitsg"),
    _categoryHint: pillCategories,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: ctaUrl,
    image_url: imageUrl,
    source: "visitsg",
    raw_date_text: null,
    source_id: sourceId,
    source_url: ctaUrl,
  };
}

/** What a card's id is made from. */
const linkOf = (card: VisitSGCard): string => card.ctaUrl || card.cardTitle_t!;

/** The site of a link, the same with and without `www.`; undefined for a title or a bare path. */
function siteOf(link: string): string | undefined {
  return /^\s*https?:\/\/(?:www\.)?([^/?#]+)/i.exec(link)?.[1].toLowerCase();
}

/** Whether both links name a site, and not the same one. */
function ofTwoSites(a: string, b: string): boolean {
  const [siteA, siteB] = [siteOf(a), siteOf(b)];
  return siteA !== undefined && siteB !== undefined && siteA !== siteB;
}

interface StoredCard {
  source_url: string | null;
  title: string;
}

/** The rows stored under the ids these links can have. Throws when they cannot be read: written blind, a card could take another event's row. */
async function storedCards(links: string[]): Promise<Map<string, StoredCard>> {
  const stored = new Map<string, StoredCard>();
  const ids = [...new Set(links.flatMap((link) => [toSourceId(link), siteSourceId(link)]))];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id, source_url, title")
      .eq("source", "visitsg")
      .in("source_id", ids.slice(i, i + ID_CHUNK));
    if (error) {
      throw new Error(
        `[visitsg] reading the stored ids failed: ${error.message || `HTTP ${status}`}`,
      );
    }
    for (const row of data) stored.set(row.source_id, row);
  }
  return stored;
}

const hasUnreadableEnd = (card: VisitSGCard): boolean =>
  !!card.eventEndDate && parseDate(card.eventEndDate) === null;

/**
 * The end a card gives. A day its month does not have ("04-31-2027") is that
 * month's last day: with no end, a show that runs for months is listed on its
 * first day only. Null for one that names no month.
 */
function cardEnd({ eventEndDate }: VisitSGCard): string | null {
  if (!eventEndDate) return null;
  const pastMonthEnd = /^(\d{2})-(?:29|30|31)-(\d{4})$/.exec(eventEndDate);
  const days = pastMonthEnd
    ? ["30", "29", "28"].map((dd) => `${pastMonthEnd[1]}-${dd}-${pastMonthEnd[2]}`)
    : [];
  return [eventEndDate, ...days].map(parseDate).find((iso) => iso !== null) ?? null;
}

/**
 * Each card's id, in order: from its ctaUrl, or its title when it has none.
 * Two sites' pages at the same path have the same `toSourceId`, and an id is one
 * row, so one card owns it and the others get their site in front. The owner is
 * the card of the site the stored row links to, whatever the order of the day's
 * listing (#453). With no such card it is one with the row's title, an event
 * that moved to another site; with no row, the first card (#263). A card that
 * has a row under its site's name keeps that one.
 */
function cardSourceIds(cards: VisitSGCard[], stored: Map<string, StoredCard>): string[] {
  const named = cards.map((card) => {
    const link = linkOf(card);
    return { card, link, id: toSourceId(link), siteId: siteSourceId(link) };
  });
  const ownerOf = (id: string): string | undefined => {
    const row = stored.get(id);
    const rowUrl = row?.source_url ?? "";
    const claims = named.filter((c) => c.id === id);
    const newcomers = claims.filter((c) => !stored.has(c.siteId));
    const owner = row
      ? (claims.find((c) => siteOf(c.link) === siteOf(rowUrl)) ??
        claims.find((c) => !ofTwoSites(rowUrl, c.link)) ??
        newcomers.find((c) => sameTitle(row.title, c.card)))
      : newcomers[0];
    return owner?.siteId;
  };
  const owners = new Map([...new Set(named.map((c) => c.id))].map((id) => [id, ownerOf(id)]));
  return named.map(({ id, siteId }) => (owners.get(id) === siteId ? id : siteId));
}

const sameTitle = (title: string, card: VisitSGCard): boolean =>
  title.trim().toLowerCase() === card.cardTitle_t!.trim().toLowerCase();

/** Up to four cards, each with its title and the date it gives in `field`. */
function sampleCards(cards: VisitSGCard[], field: "eventStartDate" | "eventEndDate"): string {
  return cards
    .slice(0, 4)
    .map((c) => {
      const raw = c[field] === undefined ? "none" : JSON.stringify(c[field]);
      return `${c.cardTitle_t!.trim()} (${field}: ${raw})`;
    })
    .join("; ");
}

/**
 * Name the cards left out for an unreadable start date. Up to half is a Watch
 * line. More than half is a date format change at STB that left a few cards
 * readable, so it escalates; none readable fails the run (CLAUDE.md rule 1),
 * as a page with no readable card does.
 */
function reportUndatedCards(undated: VisitSGCard[], total: number): void {
  if (undated.length === 0) return;
  const expected = "eventStartDate (expected MM-DD-YYYY)";
  const sample = sampleCards(undated, "eventStartDate");
  if (undated.length === total) {
    throw new Error(`[visitsg] 0 of ${total} cards have a readable ${expected}: ${sample}`);
  }
  const counted = `${undated.length} of ${total} cards have no readable ${expected}`;
  const formatChanged = undated.length * 2 > total;
  const detail = formatChanged
    ? `${counted}, more than half, so the date format likely changed at STB and this run did not write them`
    : `${counted}, so this run did not write them`;
  recordUnreadableDates("eventStartDate", detail, sample, formatChanged);
}

/** Name the cards written with an end that is not the one STB gave (#269), by the same rule. */
function reportUnreadableEnds(cards: VisitSGCard[], total: number): void {
  if (cards.length === 0) return;
  const counted = `${cards.length} of ${total} cards have no readable eventEndDate (expected MM-DD-YYYY)`;
  const formatChanged = cards.length * 2 > total;
  const detail =
    `${counted}, ${formatChanged ? "more than half, so the date format likely changed at STB and" : "so"} ` +
    "they end on the last day of that month, or have no end";
  recordUnreadableDates("eventEndDate", detail, sampleCards(cards, "eventEndDate"), formatChanged);
}

function recordUnreadableDates(
  selector: "eventStartDate" | "eventEndDate",
  detail: string,
  sample: string,
  formatChanged: boolean,
): void {
  console.error(`[visitsg] ${detail}: ${sample}`);
  recordStructureWarning({
    source: "visitsg",
    selector,
    detail,
    url: PAGE_URL,
    sample,
    ...(formatChanged ? {} : { kind: "unwritten" as const }),
  });
}

/**
 * Issue #6 — for events still missing price after JSON-LD enrichment,
 * try learned price patterns from `price_patterns` table. PR 6a of
 * inline-autofix-removal: when the learned-pattern miss too, hand the
 * snippet to `applyPriceAutoFix` (DeepSeek runs during the scrape,
 * subject to throttle + scrape-session dedup) instead of writing
 * `raw_price_text` and waiting for the 5:00 SGT cron.
 *
 * Both visitsg and mandai are wired this way as the MVP for #6 (the
 * two sources with the largest price-missing audit gaps). Other
 * sources still rely on their hardcoded extractors and will be
 * migrated incrementally.
 */
export async function enrichPriceFromPatterns(inserts: EventInsert[]): Promise<void> {
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining priceless card.
  const priceTargets = inserts.flatMap((ev) => {
    if (ev.price_min != null || ev.is_free || !ev.description) return [];
    const prose = extractPriceProse(ev.description);
    return prose ? [{ ev, prose }] : [];
  });

  // Load "already asked DeepSeek about this prose" from the DB before the
  // autofix runs. These `EventInsert`s were just built from the source page, so
  // `price_asked_at` is undefined on all of them until this point — without it
  // the skip inside applyPriceAutoFix can never fire and the same card is
  // re-billed every run (measured: 2,293 tokens on two consecutive slow runs
  // even after the stamp was landing in the DB). One request for the batch.
  await hydratePriceAskState(
    "visitsg",
    priceTargets.map(({ ev }) => ev),
  );

  await mapWithConcurrency(priceTargets, DEEPSEEK_CONCURRENCY, async ({ ev, prose }) => {
    const learned = await tryPricePatterns("visitsg", prose);
    if (learned) {
      ev.price_min = learned.min;
      ev.price_max = learned.max;
      ev.currency = learned.currency;
      if (learned.isFree) ev.is_free = true;
    } else {
      await applyPriceAutoFix(ev, "visitsg", prose);
    }
  });
}

type VenueId =
  | "esplanade"
  | "gbtb"
  | "natgallery"
  | "sentosa"
  | "kempinski"
  | "malayheritage"
  | "mandai"
  | "stb"
  | "eventbrite"
  | "sistic"
  | "nhb"
  | "sam"
  | "biglive"
  | "lamc"
  | "minecraftexperience"
  | "scienceedu"
  | "portalsexperience"
  | "ruanatworkz";

const VENUE_PATTERNS: Array<{ id: VenueId; re: RegExp }> = [
  { id: "esplanade", re: /^https?:\/\/(www\.)?esplanade\.com\//i },
  { id: "gbtb", re: /^https?:\/\/(www\.)?gardensbythebay\.com\.sg\//i },
  { id: "natgallery", re: /^https?:\/\/(www\.)?nationalgallery\.sg\//i },
  { id: "sentosa", re: /^https?:\/\/(www\.)?sentosa\.com\.sg\//i },
  { id: "kempinski", re: /^https?:\/\/(www\.)?kempinski\.com\//i },
  { id: "malayheritage", re: /^https?:\/\/(www\.)?malayheritage\.gov\.sg\//i },
  { id: "mandai", re: /^https?:\/\/(www\.)?mandai\.com\//i },
  { id: "stb", re: /^https?:\/\/(www\.)?stb\.gov\.sg\//i },
  // Both eventbrite.sg and sistic.com.sg expose schema.org Event JSON-LD with
  // explicit ISO startDate (parseIsoDate handles them via the default branch
  // in enrichFromVenueJsonLd — no per-venue parser needed). Adding them here
  // unblocks visitsg events whose ctaUrl is a ticket page on either platform:
  // STB's list-API gives a date-only event_start_date, the venue page has the
  // real time. Without enrichment those rows store midnight UTC and the audit
  // flags them as wrong_time even though the visitsg scraper "did its job".
  { id: "eventbrite", re: /^https?:\/\/(www\.)?eventbrite\.(sg|com)\//i },
  { id: "sistic", re: /^https?:\/\/(www\.)?sistic\.com\.sg\//i },
  // NHB venues (Asian Civilisations Museum, Peranakan Museum, etc.) — pages
  // often expose ISO Event JSON-LD AND tier-anchored body prices like
  // "$12 for Singaporeans / $25 for Foreign Residents". Without this entry,
  // visitsg events with NHB ctaUrl skipped enrichment entirely; the audit's
  // 2026-05-03 run found visitsg `price_missing` for Let's Play (acm),
  // Peacock Power (peranakanmuseum), and Garden of Senses (acm).
  { id: "nhb", re: /^https?:\/\/(www\.)?nhb\.gov\.sg\//i },
  // P1d (2026-06-21 audit) — third-party ticket / promoter / venue pages that
  // visitsg's editorial team links out to. These domains ship the canonical
  // SGD ticket price either in JSON-LD offers (biglive EventSeries with a
  // Singapore subEvent) or in body prose (SAM "Singapore Citizens & PRs: $X
  // | Tourists: $Y" / LAMC "Standard: S$X" / Minecraft "Price: From $X for
  // adult" / ScienceCentre / PortalsExperience / RuanatWorkz). The visitsg
  // STB API doesn't carry price reliably; without these patterns the rows
  // stored `price_min = null` and the audit flagged `price_missing`.
  { id: "sam", re: /^https?:\/\/(www\.)?singaporeartmuseum\.sg\//i },
  { id: "biglive", re: /^https?:\/\/(www\.)?bigliveco\.com\//i },
  { id: "lamc", re: /^https?:\/\/(www\.)?lamcpresents\.com\//i },
  { id: "minecraftexperience", re: /^https?:\/\/(www\.)?minecraftexperience\.com\//i },
  { id: "scienceedu", re: /^https?:\/\/(www\.)?science\.edu\.sg\//i },
  { id: "portalsexperience", re: /^https?:\/\/(www\.)?portals-experience\.sg\//i },
  { id: "ruanatworkz", re: /^https?:\/\/(www\.)?ruanatworkz\.com\//i },
];

export function venueOf(url: string): VenueId | null {
  for (const { id, re } of VENUE_PATTERNS) {
    if (re.test(url)) return id;
  }
  return null;
}

const ENRICH_FETCH_LIMIT = 50;
const ENRICH_FETCH_TIMEOUT_MS = 10_000;
const SANITY_MIN_YEAR = 2020;

/**
 * Coerce a JSON-LD ISO datetime (e.g. "2026-05-03T19:30:00+08:00") to the
 * scraper's standard ISO output. Returns null when the value is missing or
 * obviously invalid (unparseable / before SANITY_MIN_YEAR).
 */
function parseIsoDate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return null;
  const year = new Date(ts).getUTCFullYear();
  if (year < SANITY_MIN_YEAR) return null;
  return trimmed;
}

/** The stored end is not after `start`, comparing instants whatever their offset. */
function endsBefore(end: string | null | undefined, start: string): boolean {
  if (!end) return false;
  const [stored, fresh] = [Date.parse(end), Date.parse(start)];
  return Number.isFinite(stored) && Number.isFinite(fresh) && stored <= fresh;
}

interface NormalisedOffer {
  price?: number;
  highPrice?: number;
  lowPrice?: number;
  priceCurrency?: string;
}

/**
 * Lift numeric price + currency from schema.org `offers`. Accepts a single
 * Offer object, an AggregateOffer (`lowPrice`/`highPrice`), or an array of
 * Offer entries. Free-text price strings ("Free", "TBA") are rejected.
 */
function extractOfferPrice(offers: unknown): {
  price_min: number;
  price_max: number;
  currency: string;
} | null {
  if (!offers) return null;

  const items: NormalisedOffer[] = Array.isArray(offers)
    ? (offers as NormalisedOffer[])
    : [offers as NormalisedOffer];

  const numbers: number[] = [];
  let currency: string | undefined;

  for (const o of items) {
    if (!o || typeof o !== "object") continue;
    const cur = typeof o.priceCurrency === "string" ? o.priceCurrency : undefined;
    if (cur && !currency) currency = cur;

    for (const key of ["price", "lowPrice", "highPrice"] as const) {
      const v = o[key];
      const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN;
      if (Number.isFinite(n) && n >= 0 && n <= MAX_REASONABLE_PRICE) numbers.push(n);
    }
  }

  if (numbers.length === 0) return null;
  return {
    price_min: Math.min(...numbers),
    price_max: Math.max(...numbers),
    currency: currency ?? "SGD",
  };
}

/**
 * P1d — biglive.com style pages ship a top-level `@type: EventSeries` with a
 * `subEvent[]` array of per-city DanceEvent objects. `extractEventJsonLd`
 * doesn't descend into EventSeries (and shouldn't — keeping that helper
 * conservative protects every other consumer). For visitsg / STB, we want
 * the SINGAPORE leg, so pick the subEvent whose `location.address`
 * mentions Singapore. Returns an Event-shaped object when found, else null.
 */
function extractSingaporeSubEvent(
  html: string,
): { startDate?: string; endDate?: string; offers?: unknown; "@type": string } | null {
  if (!html) return null;
  const blocks: string[] = [];
  const scriptRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    const body = m[1].trim();
    if (body) blocks.push(body);
  }

  function locationMentionsSingapore(loc: unknown): boolean {
    if (!loc || typeof loc !== "object") return false;
    const obj = loc as Record<string, unknown>;
    const addr = obj.address;
    if (addr && typeof addr === "object") {
      const a = addr as Record<string, unknown>;
      const fields = [a.addressLocality, a.addressCountry, a.addressRegion, a.streetAddress];
      for (const f of fields) {
        if (typeof f === "string" && /\bsingapore\b/i.test(f)) return true;
      }
    }
    if (typeof obj.name === "string" && /\bsingapore\b/i.test(obj.name)) return true;
    return false;
  }

  function walk(node: unknown): ReturnType<typeof extractSingaporeSubEvent> {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    const subEvents = obj.subEvent;
    if (Array.isArray(subEvents)) {
      for (const sub of subEvents) {
        if (sub && typeof sub === "object") {
          const s = sub as Record<string, unknown>;
          if (locationMentionsSingapore(s.location)) {
            // Roadmap I2 (2026-06-21): strip placeholder sentinels
            // (0001-01-01 / 2099+ / midnight-far-future) before they reach
            // parseIsoDate downstream.
            const rawStart = typeof s.startDate === "string" ? s.startDate : undefined;
            const rawEnd = typeof s.endDate === "string" ? s.endDate : undefined;
            return {
              "@type": typeof s["@type"] === "string" ? (s["@type"] as string) : "Event",
              startDate: rawStart && !looksLikePlaceholderInstant(rawStart) ? rawStart : undefined,
              endDate: rawEnd && !looksLikePlaceholderInstant(rawEnd) ? rawEnd : undefined,
              offers: s.offers,
            };
          }
        }
      }
    }
    if (Array.isArray(obj["@graph"])) {
      const found = walk(obj["@graph"]);
      if (found) return found;
    }
    return null;
  }

  for (const body of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    const found = walk(parsed);
    if (found) return found;
  }
  return null;
}

/**
 * VisitSG's API often returns the editorial "feature window" rather than the
 * actual event run for events that link out to third-party venues. When the
 * ctaUrl points to a venue with reliable schema.org JSON-LD, refetch and
 * override start_time/end_time (and price when offered) with the source-of-
 * truth values from the venue page. Reads at most ENRICH_FETCH_LIMIT venue
 * pages per run, failed ones included, and reports the rest as a budget
 * truncation. A page that fails to load is skipped and recorded through
 * `recordSweepFailures` under `visitsg`, whichever venue's domain refused (#126).
 *
 * Esplanade pages use a US-format date string and need parseEsplanadeDate;
 * every other supported venue exposes ISO dates with explicit timezone, so
 * we use them as-is.
 */
export async function enrichFromVenueJsonLd(
  inserts: EventInsert[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  const candidates = inserts.flatMap((ev) => {
    const venue = ev.source_url ? venueOf(ev.source_url) : null;
    return ev.source_url && venue ? [{ ev, venue, fetchUrl: ev.source_url.split("?")[0] }] : [];
  });
  if (candidates.length > ENRICH_FETCH_LIMIT) {
    const detail =
      `${candidates.length} venue pages to read but the fetch budget is ` +
      `${ENRICH_FETCH_LIMIT} — ${candidates.length - ENRICH_FETCH_LIMIT} not read this run, ` +
      "so those events are not enriched from their venue page";
    console.error(`[visitsg] ${detail}`);
    recordStructureWarning({
      source: "visitsg",
      selector: "venue ctaUrl pages (ENRICH_FETCH_LIMIT)",
      detail,
      url: PAGE_URL,
      truncation: "budget",
    });
  }

  let count = 0;
  const toRead = candidates.slice(0, ENRICH_FETCH_LIMIT);
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (const { ev, venue, fetchUrl } of toRead) {
    let html: string;
    try {
      const res = await fetchFn(fetchUrl, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(ENRICH_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        failed.push({ source: "visitsg", url: fetchUrl, status: res.status });
        continue;
      }
      // The abort timer still runs while the body streams.
      html = await res.text();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      failed.push({ source: "visitsg", url: fetchUrl, error });
      continue;
    }
    try {
      // P1d — try the direct Event first, then fall back to EventSeries →
      // Singapore subEvent for pages like bigliveco.com that wrap each city's
      // run inside one EventSeries node.
      const ld =
        extractEventJsonLd(html) ??
        (extractSingaporeSubEvent(html) as ReturnType<typeof extractEventJsonLd>);
      if (!ld) {
        // No JSON-LD Event at all, but we may still lift price from body
        // prose (LAMC / SAM / Minecraft style — JSON-LD-less promoter pages).
        const priceMissing = ev.price_min === undefined || ev.price_min === null;
        if (priceMissing) {
          const bodyPrice = extractBodyPrice(html);
          if (bodyPrice) {
            ev.price_min = bodyPrice.price_min;
            ev.price_max = bodyPrice.price_max;
            ev.currency = bodyPrice.currency;
            if (bodyPrice.price_min > 0) ev.is_free = false;
            count++;
          }
        }
        continue;
      }

      // Roadmap I2 (2026-06-21): a placeholder sentinel (0001-01-01 / 2099+ /
      // midnight far in the future) is not a date, whether the page states the
      // event directly or inside an `EventSeries`. `looksLikePlaceholderInstant`
      // calls every non-ISO date a placeholder, and an Esplanade page writes
      // its dates in US format, so it is asked about ISO dates only.
      const real = (value: string | undefined) =>
        value && /^\d{4}-/.test(value) && looksLikePlaceholderInstant(value) ? undefined : value;
      const parse = venue === "esplanade" ? parseEsplanadeDate : parseIsoDate;
      const newStart = parse(real(ld.startDate));
      const newEnd = parse(real(ld.endDate));

      let touched = false;
      if (newStart) {
        ev.start_time = newStart;
        touched = true;
      }
      if (newEnd) {
        ev.end_time = newEnd;
        touched = true;
      } else if (newStart && endsBefore(ev.end_time, newStart)) {
        // The card's end is UTC midnight of its date (08:00 SGT, #261): kept
        // next to the page's 21:00 start it ends the event before it begins.
        ev.end_time = null;
        touched = true;
      }

      const priceMissing = ev.price_min === undefined || ev.price_min === null;
      if (priceMissing) {
        const offers = extractOfferPrice(ld.offers);
        if (offers) {
          ev.price_min = offers.price_min;
          ev.price_max = offers.price_max;
          ev.currency = offers.currency;
          if (offers.price_min > 0) ev.is_free = false;
          touched = true;
        } else {
          // Body-text fallback when the venue page omits offers from JSON-LD.
          // Most NHB / Esplanade / Sentosa pages put the price in prose like
          // "$12 for Singaporeans and Permanent Residents; $25 for Foreign
          // Residents", "Tickets from $48", or "$12.00". The audit's
          // `extractGenericFromHtml` already detects these — mirror that
          // signal here so the scraper stores what the audit already sees.
          const bodyPrice = extractBodyPrice(html);
          if (bodyPrice) {
            ev.price_min = bodyPrice.price_min;
            ev.price_max = bodyPrice.price_max;
            ev.currency = bodyPrice.currency;
            if (bodyPrice.price_min > 0) ev.is_free = false;
            touched = true;
          }
        }
      }

      if (touched) count++;
    } catch {
      // best-effort enrichment — skip a page that will not parse
    }
  }
  recordSweepFailures(failed, new Set(toRead.map(({ fetchUrl }) => fetchUrl)).size);
  if (count > 0) {
    console.log(`[visitsg] Enriched ${count} venue events from JSON-LD`);
  }
  return count;
}

/**
 * Body-text price fallback for venue pages whose JSON-LD omits offers.
 *
 * Follows the audit's `audit-prices.ts:extractGenericFromHtml` patterns, so a
 * scraper enrichment reads a page much as the verifier does:
 *   1. `<meta property|name="product:price:amount" content="X">`
 *   2. Tier-anchored prose: `$12 for Singaporeans` / `$25 for Foreign` /
 *      `$X per participant` / `Tickets from $X`
 *   3. Single anchor: `S$12.00` / `From SGD 50` / "Free admission"
 *
 * Skips fee-noise phrases (`minimum spending of $50`) the same way
 * `audit-prices.ts:PRICE_NOISE_PHRASES_RE` does. "$5 off" as a discount is the
 * scraper's own reading, so the audit can differ on a page (#449). ADD-only —
 * appended after the existing JSON-LD `offers` extraction; never overrides a
 * JSON-LD price.
 */
interface ExtractedPrice {
  price_min: number;
  price_max: number;
  currency: string;
}

const NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|\bUS\$|usd\s*\$|s\$\d{4,}/i;

/**
 * What follows the amount in "$5 off", "$5 off your ticket". A closed list:
 * "$20 off peak", "$15 off Broadway" and "$30 off the menu" are prices.
 */
const DISCOUNT_RE =
  /^[\s-]*off(?=\s*(?:$|[.;!)*]|(?:your|with|when|if|for|on|each|every|all|any|per|tickets?|admission|appl(?:y|ies))\b))/i;

// P1d — concert/event promoter pages frequently advertise "Priority Entry
// Add-On: S$30", "Meet & Greet Add-On: S$150", "early-bird add-on", etc.
// These are extras layered on top of a Standard ticket and must NOT be
// treated as primary prices. Used to skip windows around `LABEL: $X` matches.
const ADDON_PHRASES_RE = /\badd[-\s]?on\b|\bupgrade\b|\bmerchandise\b|\bmerch\b/i;

const META_PRICE_RE =
  /<meta\s+(?:property|name)=["']product:price:amount["']\s+content=["'](\d+(?:\.\d+)?)["']/i;

const META_CURRENCY_RE =
  /<meta\s+(?:property|name)=["']product:price:currency["']\s+content=["']([A-Z]{3})["']/i;

const TIER_PRICE_RE =
  /(?:S\$|\$)\s*(\d+(?:\.\d+)?)\s*(?:for|per|\/\s*)\s*(?:Singaporean|Permanent\s+Resident|PR\b|Foreign|Tourist|Local|Citizen|adult|child|participant|pax|person|head|ticket|group)/gi;

// P1d — mirror of TIER_PRICE_RE but with LABEL BEFORE the price. Captures
// patterns like "Singapore Citizens & PRs: $15", "Tourists and Foreign
// Residents: $20", "Standard: S$158", "Adult: $30", "Child: $20". The label
// list is intentionally tight — adding bare words like "Price" would invite
// false positives from "Price: TBA" / "Price varies" / "Price list".
//
// `\b` anchors prevent prefix-matches: "Pri" inside "Priority" must NOT match
// "PRs?". Add-on windows ("Priority Entry Add-On: S$30") are filtered
// downstream by checking ADDON_PHRASES_RE against the match window.
const LABEL_PRICE_RE =
  /\b(?:Singaporeans?|Permanent\s+Residents?|PRs?|Foreigners?|Tourists?|Locals?|Citizens?|Standard|Adults?|Childrens?|Child|Members?|Concession|Students?|Seniors?)\b[^.\n:|]*:\s*(?:S\$|SGD\s*|\$)\s*(\d+(?:\.\d+)?)/gi;

/** Not global: `.exec()` on a global regex reads the next page from `lastIndex`. */
const FROM_PRICE_RE = /(?:Tickets\s+from|From)\s+(?:S\$|SGD\s*|\$)\s*(\d+(?:\.\d+)?)/i;

const SOLO_PRICE_RE = /(?:S\$|SGD\s*|\$)\s*(\d+(?:\.\d+)?)/g;

const FREE_ADMISSION_RE =
  /\b(?:free\s+(?:admission|entry|event)|complimentary|no\s+admission\s+fee)\b/i;

/**
 * A script that holds code, so not prose: SISTIC's Next.js flight payload names
 * its rows "$1" and "$17", which `SOLO_PRICE_RE` read as SGD 1-17 (#345). JSON
 * data scripts stay: Sentosa's recorded page has no text outside its
 * `__JSS_STATE__`, so a Sentosa price is in there. That is why this is not
 * `kallang-detail.ts`'s `detailToText`, which drops every script.
 */
const CODE_SCRIPT_RE =
  /<script\b(?![^>]*\btype\s*=\s*["']?application\/(?:[\w.-]+\+)?json\b)[^>]*>[\s\S]*?<\/script>/gi;

function extractBodyPrice(html: string): ExtractedPrice | null {
  if (!html) return null;
  // Strip noise first so it can't poison `SOLO_PRICE_RE`.
  const text = html
    .replace(CODE_SCRIPT_RE, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const isDiscount = (m: RegExpExecArray) => {
    const end = m.index + m[0].length;
    return DISCOUNT_RE.test(text.slice(end, end + 30));
  };

  // 1. og:price meta tags
  const meta = META_PRICE_RE.exec(html);
  if (meta) {
    const n = Number.parseFloat(meta[1]);
    if (Number.isFinite(n) && n > 0) {
      const cur = META_CURRENCY_RE.exec(html)?.[1] ?? "SGD";
      return { price_min: n, price_max: n, currency: cur };
    }
  }

  // 2. Tier-anchored: "$12 for Singaporeans", "$25 for Foreign Residents",
  //    "$30 per participant", AND label-before: "Singaporeans: $15",
  //    "Standard: S$158", "Tourists: $20".
  //
  // Both directions feed the same pool; the resulting min/max envelopes every
  // tier we found. Add-on windows ("Priority Entry Add-On: S$30") are
  // filtered out — they're add-ons layered on top of the base ticket, not a
  // distinct tier.
  const tierAmounts: number[] = [];
  for (const m of text.matchAll(TIER_PRICE_RE)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) tierAmounts.push(n);
  }
  for (const m of text.matchAll(LABEL_PRICE_RE)) {
    // Only check the matched label-and-price span itself for add-on noise
    // (e.g. "Priority Entry Add-On: S$30"). Widening to ±60 chars would also
    // strike out legitimate "Standard: S$158" when an unrelated add-on
    // sentence sits in the same paragraph.
    if (ADDON_PHRASES_RE.test(m[0]) || isDiscount(m)) continue;
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) tierAmounts.push(n);
  }
  if (tierAmounts.length > 0) {
    return {
      price_min: Math.min(...tierAmounts),
      price_max: Math.max(...tierAmounts),
      currency: "SGD",
    };
  }

  // 3. "Tickets from $48"
  const from = FROM_PRICE_RE.exec(text);
  if (from && !isDiscount(from)) {
    const n = Number.parseFloat(from[1]);
    if (Number.isFinite(n) && n > 0) {
      return { price_min: n, price_max: n, currency: "SGD" };
    }
  }

  // 4. Free admission marker. It does not read who enters free, so a page that
  //    lets only children in free is 0 too (#449). Every rule that tried to read
  //    it turned free events into paid ones on the next wording (PR #457).
  if (FREE_ADMISSION_RE.test(text)) {
    return { price_min: 0, price_max: 0, currency: "SGD" };
  }

  // 5. Solo `$X` anywhere in text — only when the surrounding ±60 chars don't
  //    contain a noise phrase. Conservative on purpose: prefer
  //    `permanently_unverifiable` over a wrong number.
  const soloAmounts: number[] = [];
  for (const m of text.matchAll(SOLO_PRICE_RE)) {
    const start = Math.max(0, (m.index ?? 0) - 60);
    const end = Math.min(text.length, (m.index ?? 0) + 60);
    const window = text.slice(start, end);
    if (NOISE_PHRASES_RE.test(window) || isDiscount(m)) continue;
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n > 0 && n < 10000) soloAmounts.push(n);
  }
  if (soloAmounts.length > 0) {
    return {
      price_min: Math.min(...soloAmounts),
      price_max: Math.max(...soloAmounts),
      currency: "SGD",
    };
  }

  return null;
}
