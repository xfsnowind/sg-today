import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { extractKallangDatesPanel } from "../lib/handlers/sportshub-dates-panel.js";
import { stripHtmlTags, resolveUrl as resolveHref, slugFromUrl } from "../lib/fetch/html-utils.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import {
  parseDateString,
  extractKallangDate,
  extractKallangJsonLdInstant,
  extractKallangTextCardTime,
  needsTimeEnrichment,
} from "../lib/handlers/sportshub.js";
import { extractKallangPrice } from "../lib/handlers/sportshub-price.js";
import { extractKallangPriceTable } from "../lib/handlers/sportshub-price-table.js";
import { kallangRunClocks, splitKallangSeries } from "../lib/handlers/sportshub-match-split.js";
import type { LiveListing, UpstreamListing } from "../lib/store/abandoned-rows.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
} from "../lib/occurrences/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { applyDateAutoFix } from "../lib/autofix/inline-autofix.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { DateTime } from "luxon";
import { fromISO, SGT, sgtDate, sgtDateParts } from "../lib/dates/sgt-time.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import { reportAbandonedRows } from "../lib/store/abandoned-rows.js";
import { recordFetchFailure } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import {
  assertSignatureConsistent,
  detailToText,
  dropEscapedDataLayer,
  dropPromoCarousels,
  onsaleSignature,
} from "../lib/handlers/kallang-detail.js";
import { extractOnSale } from "../lib/onsale/onsale-extract.js";
import { onSaleTiersColumnEnabled } from "../lib/onsale/on-sale-tiers-column.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.thekallang.com.sg";
/**
 * AEM listing URL (2026-08-24). The pre-rebuild `${BASE_URL}/events` still
 * answers HTTP 200 with a content-less shell — no event cards, no
 * `href="/events/<slug>"` links — so pointing at the wrong path here fails as
 * a SILENT `{found: 0, status: success}`, which is exactly how this scraper
 * went unnoticed for 60 days. Exported so a test can pin it.
 */
export const EVENTS_URL = `${BASE_URL}/en/things-to-do/events.html`;
/**
 * Legacy Drupal-era listing, retained ONLY as a fallback for
 * `parseEventCards`. See `scrapeSportsHub`.
 */
const LEGACY_EVENTS_URL = `${BASE_URL}/events`;
const MAX_PAGES = 3;
// Cap how many detail pages we fetch per scraper run (price + time).
const MAX_DETAIL_FETCHES = 100;
const DETAIL_BATCH_SIZE = 5;

// parseDateString imported from lib/handlers/sportshub.ts

export function resolveUrl(href: string): string {
  return resolveHref(href, BASE_URL);
}

export function slugFromHref(href: string, title: string): string {
  return slugFromUrl(resolveUrl(href), title);
}

const stripTags = stripHtmlTags;

/**
 * The Kallang / Sports Hub AEM listing parser (2026-08-24).
 *
 * ADDED as the primary listing path when thekallang.com.sg was rebuilt on
 * Adobe AEM. `parseEventCards` (below) is left untouched as the legacy
 * fallback — see the four-step MODIFY/REMOVE discipline in CLAUDE.md.
 *
 * AEM's `cardListing` component server-renders the WHOLE event list as an
 * HTML-escaped JSON blob in its `data-props` attribute:
 *
 *   <div data-cmp-is="cardListing" data-component="cardListing"
 *        data-props="{&quot;cardList&quot;:[…],&quot;featuredCardList&quot;:[…]}">
 *
 * So the listing needs no DOM scraping and no headless browser: one GET
 * yields structured data. Notable properties, all verified live:
 *
 *  - `cardList` is the authoritative complete list (33 events on capture day).
 *    `featuredCardList` is a 2-row hero duplicate of entries already present
 *    in `cardList`, and is deduped away by `webDetailPath`.
 *  - There is NO pagination — the blob is the whole list. `MAX_PAGES` no
 *    longer applies to this path.
 *  - Each row carries `dates: string[]` of YYYY-MM-DD days, so no date text
 *    parsing happens at the listing level at all.
 *  - `dates[]` is PREFERRED over the `displayDate` prose because the two
 *    genuinely disagree on live rows (Power Station: "22 Aug 2026" vs
 *    ["2026-08-20"]; Pokémon RUN: "7 & 8 Nov 2026" vs 06/07 Nov). `dates[]`
 *    is machine data; `displayDate` is editor-typed. `displayDate` is still
 *    kept verbatim as `raw_date_text` so the rule engine, the detail-page
 *    drift correction, and `applyDateAutoFix` all keep a text signal — and
 *    for "Multiple dates" rows it is the only human-readable label there is.
 *  - Non-contiguous `dates[]` become a RECURRING series with one occurrence
 *    per listed day rather than a first→last span. Fan Swap Zone runs 9 days
 *    scattered across Aug/Oct/Dec; spanning them would advertise four months
 *    of phantom availability.
 *
 * There is no `application/ld+json` anywhere on the new site (listing or
 * detail), so `extractKallangJsonLdInstant` is dead weight for this source
 * now — it is still called in `scrapeSportsHub` and still correctly returns
 * null, so it costs nothing and keeps working if the CMS ever re-adds it.
 */
interface AemCard {
  title?: unknown;
  description?: unknown;
  displayDate?: unknown;
  dates?: unknown;
  venue?: unknown;
  priceType?: unknown;
  tag?: unknown;
  image?: unknown;
  imageMobile?: unknown;
  webDetailPath?: unknown;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `/en/things-to-do/events/good-pet-fair.html` → `good-pet-fair`. */
function aemSlug(webDetailPath: string, fallbackTitle: string): string {
  return slugFromUrl(webDetailPath.replace(/\.html$/i, ""), fallbackTitle);
}

/**
 * `unwritten` collects the ids of the cards the blob lists but yields no event
 * for (no dates yet, or no title). They are still listed, so the abandoned-row
 * check counts them as seen (#294). A featuredCardList copy of a card that did
 * yield an event is not one of them.
 */
export function parseCardListingJson(html: string, unwritten: string[] = []): ScraperEvent[] {
  if (!html) return [];

  const blobRe = /data-cmp-is="cardListing"[^>]*?\sdata-props="([^"]*)"/gi;
  const byPath = new Map<string, ScraperEvent>();
  const unwrittenByPath = new Map<string, string>();
  let blob: RegExpExecArray | null;

  while ((blob = blobRe.exec(html)) !== null) {
    let props: { cardList?: unknown; featuredCardList?: unknown };
    try {
      props = JSON.parse(decodeHtmlEntities(blob[1]));
    } catch {
      // A malformed blob must not take the run down — the caller falls back
      // to the legacy card parser and, failing that, logs a real zero.
      continue;
    }

    // cardList FIRST so its richer rows (they carry `dates`/`priceType`,
    // which featuredCardList entries do not) win the dedup.
    for (const list of [props.cardList, props.featuredCardList]) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const card = raw as AemCard;
        const event = cardToEvent(card);
        if (!event) {
          if (typeof card.webDetailPath === "string" && card.webDetailPath) {
            const title = typeof card.title === "string" ? card.title.trim() : "";
            unwrittenByPath.set(resolveUrl(card.webDetailPath), aemSlug(card.webDetailPath, title));
          }
          continue;
        }
        const key = event.source_url ?? event.source_id;
        if (byPath.has(key)) continue;
        byPath.set(key, event);
      }
    }
  }

  for (const [path, id] of unwrittenByPath) {
    if (!byPath.has(path)) unwritten.push(id);
  }
  return [...byPath.values()];
}

function cardToEvent(card: AemCard): ScraperEvent | null {
  const title = typeof card.title === "string" ? card.title.trim() : "";
  const webDetailPath = typeof card.webDetailPath === "string" ? card.webDetailPath : "";
  if (!title || !webDetailPath) return null;

  const displayDate = typeof card.displayDate === "string" ? card.displayDate.trim() : "";
  const days = Array.isArray(card.dates)
    ? [
        ...new Set(
          card.dates.filter((d): d is string => typeof d === "string" && ISO_DAY_RE.test(d)),
        ),
      ].sort()
    : [];
  // No machine date and no prose → nothing to anchor the event to. Skipping is
  // correct (the old parser did the same for an unparseable card) but it must
  // stay observable, hence the counter logged by the caller.
  if (days.length === 0) return null;

  const startDay = days[0];
  const endDay = days[days.length - 1];
  // Contiguity decides span-vs-series. A gap means the venue is NOT open
  // in between, so a first→last span would be a lie.
  const contiguous = days.every((d, i) => i === 0 || dayAfter(days[i - 1]) === d);

  const venue = typeof card.venue === "string" ? card.venue.trim() : "";
  const rawDesc = typeof card.description === "string" ? stripTags(card.description).trim() : "";
  const description = rawDesc
    ? (venue ? `${rawDesc} (${venue})` : rawDesc).slice(0, 500)
    : venue || null;

  const tagName =
    card.tag &&
    typeof card.tag === "object" &&
    typeof (card.tag as { name?: unknown }).name === "string"
      ? (card.tag as { name: string }).name
      : "";

  const imageRaw =
    typeof card.image === "string" && card.image
      ? card.image
      : typeof card.imageMobile === "string"
        ? card.imageMobile
        : "";

  // `priceType` is the CMS's own Free/Payable tag — the same class of
  // authoritative CMS signal as visitsg's `cardPillCategory`. Anything other
  // than an explicit "Free" stays paid; upsert-time price priority still
  // corrects an optimistic free flag if a >0 price turns up later.
  const isFree = typeof card.priceType === "string" && /^free$/i.test(card.priceType.trim());

  const sourceUrl = resolveUrl(webDetailPath);
  const event: ScraperEvent = {
    title,
    description,
    start_time: `${startDay}T00:00:00.000Z`,
    end_time: days.length > 1 && contiguous ? `${endDay}T00:00:00.000Z` : null,
    category: categorizeEvent(`${tagName} ${title}`, description, isFree, "sportshub"),
    _categoryHint: tagName,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: imageRaw ? resolveUrl(imageRaw) : null,
    source: "sportshub",
    raw_date_text: displayDate || null,
    source_id: aemSlug(webDetailPath, title),
    source_url: sourceUrl,
  };

  if (days.length > 1 && !contiguous) {
    event.is_recurring = true;
    event.recurrence_pattern = displayDate || null;
    event.end_time = `${endDay}T00:00:00.000Z`;
    event._pendingOccurrences = days.map((date) => ({ date }));
  }

  return event;
}

/** Next calendar day for a YYYY-MM-DD string, via the Luxon SGT wrapper. */
function dayAfter(day: string): string {
  return DateTime.fromISO(day, { zone: SGT }).plus({ days: 1 }).toFormat("yyyy-MM-dd");
}

/** Minimal entity decode for a `data-props` attribute value. */
function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/**
 * Parse all event cards from Kallang/Sports Hub HTML.
 * Card structure:
 *   <div class="event-card col-lg-4">
 *     <div class="event-card__banner">
 *       <span class="tags__item events">Category</span>
 *       <a class="event-card__link" href="/events/slug">
 *         <img class="event-card__img" src="..." alt="...">
 *       </a>
 *     </div>
 *     <div class="event-card__body">
 *       <a class="event-card__title" href="/events/...">TITLE</a>
 *       <div class="event-card__location">Venue</div>
 *       <div class="event-card__time">date range</div>
 *       <div class="event-card__desc">Description</div>
 *     </div>
 *   </div>
 */
export function parseEventCards(html: string): ScraperEvent[] {
  const cards: ScraperEvent[] = [];

  // Match each top-level event card div (class="event-card col-lg-4" etc, NOT inner event-card__banner)
  const cardRegex =
    /<div[^>]+class="event-card col[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]+class="event-card col|$)/gi;
  let m: RegExpExecArray | null;

  while ((m = cardRegex.exec(html)) !== null) {
    const card = m[1];

    // Title and link from event-card__title anchor
    const titleAnchorMatch = card.match(
      /<a[^>]+class="[^"]*event-card__title[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    // Fallback to event-card__link
    const linkMatch =
      titleAnchorMatch ||
      card.match(/<a[^>]+class="[^"]*event-card__link[^"]*"[^>]+href="([^"]+)"[^>]*>/i);

    const rawHref = linkMatch ? linkMatch[1] : "";
    const rawTitle = titleAnchorMatch ? stripTags(titleAnchorMatch[2]) : "";

    if (!rawTitle || rawTitle.length < 2) continue;

    // Image — find any img src in the card (usually /sites/default/files/...)
    const imgMatch = card.match(/src="(\/sites\/[^"]+)"/i) || card.match(/<img[^>]+src="([^"]+)"/i);
    const rawImg = imgMatch ? imgMatch[1] : "";
    const imageUrl = rawImg ? resolveUrl(rawImg) : null;

    // Date / time — skip events with no parseable date (don't default to today)
    const timeMatch = card.match(
      /<div[^>]+class="[^"]*event-card__time[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const rawTime = timeMatch ? stripTags(timeMatch[1]) : "";
    if (!rawTime) continue; // No date text found — skip event
    const [startTime, endTime] = parseDateString(rawTime);
    if (!startTime) continue; // Date parse failed — skip event

    // Venue / location
    const locMatch = card.match(
      /<div[^>]+class="[^"]*event-card__location[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const venue = locMatch ? stripTags(locMatch[1]) : "";

    // Description
    const descMatch = card.match(
      /<div[^>]+class="[^"]*event-card__desc[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const rawDesc = descMatch ? stripTags(descMatch[1]) : "";
    const description = rawDesc
      ? (venue ? `${rawDesc} (${venue})` : rawDesc).slice(0, 500)
      : venue || null;

    // Category tag
    const tagMatch = card.match(/<span[^>]+class="[^"]*tags__item[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const categoryHint = tagMatch ? stripTags(tagMatch[1]) : "";

    const sourceUrl = rawHref ? resolveUrl(rawHref) : null;
    const sourceId = slugFromHref(rawHref, rawTitle);

    cards.push({
      title: rawTitle,
      description,
      start_time: startTime,
      end_time: endTime,
      category: categorizeEvent(`${categoryHint} ${rawTitle}`, description, false, "sportshub"),
      _categoryHint: categoryHint,
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "sportshub",
      raw_date_text: rawTime || null,
      source_id: sourceId,
      source_url: sourceUrl,
    } satisfies ScraperEvent);
  }

  return cards;
}

export async function scrapeSportsHub(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const inserts: ScraperEvent[] = [];
  const seen = new Set<string>();

  const fetchListing = async (url: string, label: string): Promise<string | null> => {
    try {
      const res = await politeFetch(url, {
        headers: {
          "User-Agent": SGTODAY_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      if (!res.ok) {
        console.warn(`[sportshub] HTTP ${res.status} on ${label}`);
        recordListingFailure({ source: "sportshub", url, status: res.status });
        return null;
      }
      return await res.text();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[sportshub] Fetch error on ${label}: ${message}`);
      recordFetchFailure({ source: "sportshub", url, error: message });
      return null;
    }
  };

  const collect = (cards: ScraperEvent[]): number => {
    let added = 0;
    for (const card of cards) {
      if (seen.has(card.source_id)) continue;
      seen.add(card.source_id);
      inserts.push(card);
      added++;
    }
    return added;
  };

  // ---- Path A (primary, 2026-08-24): AEM cardListing JSON --------------
  // One GET is the whole list — the blob is not paginated. See
  // `parseCardListingJson` for why this replaced the DOM scrape.
  let fromBlob = 0;
  const unwritten: string[] = [];
  const aemHtml = await fetchListing(EVENTS_URL, "AEM listing");
  if (aemHtml) {
    const fromJson = parseCardListingJson(aemHtml, unwritten);
    console.log(
      `[sportshub] AEM cardListing: ${fromJson.length} events, ` +
        `${unwritten.length} listed cards skipped (no dates or no title)`,
    );
    fromBlob = collect(fromJson);

    // Belt-and-braces: if the CMS ever re-renders real cards into this page,
    // pick those up too rather than depending on the blob alone.
    if (inserts.length === 0) {
      const domCards = parseEventCards(aemHtml);
      if (domCards.length > 0) {
        console.warn(`[sportshub] AEM blob empty; fell back to DOM cards on the AEM page`);
        collect(domCards);
      }
    }
  }

  // ---- Path B (legacy fallback): the pre-rebuild Drupal card DOM --------
  // Kept so a partial CMS rollback, a cached edge response, or a
  // staging/alternate host serving the old template still yields events
  // instead of a silent zero. Skipped entirely once Path A produced rows, so
  // the healthy case costs no extra requests.
  if (inserts.length === 0) {
    console.warn(`[sportshub] AEM listing yielded 0 events — trying legacy ${LEGACY_EVENTS_URL}`);
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = page === 0 ? LEGACY_EVENTS_URL : `${LEGACY_EVENTS_URL}?page=${page}`;
      const html = await fetchListing(url, `legacy page ${page}`);
      if (!html) break;
      const cards = parseEventCards(html);
      console.log(`[sportshub] Legacy page ${page}: ${cards.length} event cards`);
      if (cards.length === 0) break;
      collect(cards);
    }
  }

  console.log(`[sportshub] Total events collected: ${inserts.length}`);

  // A zero here is a BROKEN scraper, not an empty venue calendar — The
  // Kallang always has upcoming concerts. The AEM rebuild produced exactly
  // this shape (`{found: 0}` + status success) and went unnoticed for 60
  // days, so say so loudly enough to show up in the digest / run log.
  // A listing that could not be fetched is already in the digest as a fetch
  // failure; only a listing that answered and parsed to nothing is a markup
  // change.
  if (inserts.length === 0 && aemHtml === null) {
    console.error(`[sportshub] ZERO events: the AEM listing ${EVENTS_URL} could not be fetched.`);
  } else if (inserts.length === 0) {
    console.error(
      `[sportshub] ZERO events parsed from ${EVENTS_URL} — the listing markup has likely changed again. ` +
        `Expected an AEM cardListing data-props blob with a cardList array.`,
    );
  }
  // One line for a broken blob, whether or not a fallback saved the run: the
  // day count keys on the detail, so the fallback outcome goes in the sample.
  if (aemHtml !== null && fromBlob === 0) {
    recordStructureWarning({
      source: "sportshub",
      selector: "cardListing data-props cardList",
      detail: "the AEM listing answered but its cardListing blob yielded 0 events",
      sample:
        inserts.length === 0
          ? "no fallback parser found any either"
          : `a fallback parser supplied ${inserts.length}`,
      url: EVENTS_URL,
    });
  }

  if (inserts.length === 0) {
    return { found: 0, created: 0, updated: 0 };
  }

  // Try extractDateTime pipeline (DB rules → shared parsers → source handler).
  // PR 4 of inline-autofix-removal: when the pipeline returns null we hand
  // the event over to applyDateAutoFix directly. applyDateAutoFix runs
  // inline before upsertEvents (in lib/autofix/inline-autofix.ts) — DeepSeek runs
  // during the scrape, subject to throttle + scrape-session dedup, so the
  // row lands in DB with its corrected start_time/end_time on the same
  // scrape tick.
  // Events with no raw_date_text have nothing to feed DeepSeek; leave
  // review_status null.
  //
  // Run ONLY the deterministic extractDateTime pipeline here. The DeepSeek
  // `applyDateAutoFix` fallback is deferred until AFTER detail enrichment
  // (below) — for sportshub the card prose carries only a date (no clock
  // time), so feeding it to DeepSeek pre-enrichment just produced a midnight
  // answer + a midnight rule that I8 rightly rejected, while the detail-page
  // JSON-LD supplies the authoritative time anyway (audit 2026-06-23). Autofix
  // now fires only as a genuine last resort for events the detail page can't
  // resolve.
  for (const event of inserts) {
    if (!event.raw_date_text) continue;
    const extracted = await extractDateTime(event.raw_date_text, "sportshub");
    const fromPipeline = extracted ? scheduleToISO(extracted) : null;
    if (fromPipeline && extracted?.start) {
      [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
    }
  }

  // Detail-page enrichment — fetch every event with a non-null source_url.
  // Two extractions per page:
  //   1. Price (always)  — Kallang detail pages render a "Price S$NN - S$MM"
  //      panel. extractKallangPrice ignores body $ amounts (which leak the
  //      Stadium's standard non-refundable S$10 fee, audit 2026-04-29).
  //   2. Show time (only when start_time is midnight UTC, i.e. card had no
  //      time and the date pipeline left it at 00:00). Same 4-strategy logic
  //      as before.
  // `needsTime`: an event lacks a real clock time when its start_time is a
  // date-only midnight placeholder. Delegates to the exported, unit-tested
  // `needsTimeEnrichment` which recognises all three serialised midnight
  // forms — UTC-literal `…T00:00:00Z`, SGT-literal `…T00:00:00+08:00`, AND
  // the SGT-midnight-as-UTC `…T16:00:00+00:00` form that the old native-hour
  // check mis-read as a real 16:00 (audit 2026-06-22 — concerts stuck at
  // midnight despite detail JSON-LD carrying 20:00).
  const needsTime = (e: ScraperEvent): boolean => needsTimeEnrichment(e.start_time);

  // `mergeDateWithTime`: swap the date portion of `existingISO` to
  // `newDate` while preserving its clock time. There are three input
  // shapes to handle, mirroring the pre-Luxon implementation:
  //   1. null existingISO → `newDate` at UTC midnight (`Z` suffix).
  //   2. SGT-midnight literal (`…T00:00:00+08:00`, set by applyDateAutoFix)
  //      → preserve the `+08:00` shape so the SGT-midnight sentinel
  //      identity propagates (used by needsTime/sgtDateComponents).
  //   3. Anything else → carry the existing native-zone clock time onto
  //      `newDate`, output in the same `Z` shape as before.
  const mergeDateWithTime = (existingISO: string | null, newDate: string): string => {
    if (!existingISO) {
      return `${newDate}T00:00:00.000Z`;
    }
    const native = fromISO(existingISO);
    // SGT-midnight literal preservation — matches the pre-Luxon regex.
    if (
      native.zone.name === SGT &&
      native.hour === 0 &&
      native.minute === 0 &&
      native.second === 0
    ) {
      return `${newDate}T00:00:00+08:00`;
    }
    // Carry the existing native-zone clock time onto the new date.
    // .toUTC() then emits the same `Z` shape as the pre-Luxon path.
    const merged = native.set({
      year: parseInt(newDate.slice(0, 4), 10),
      month: parseInt(newDate.slice(5, 7), 10),
      day: parseInt(newDate.slice(8, 10), 10),
    });
    return merged.toUTC().toISO()!;
  };

  // Extract SGT calendar date components from an event.start_time. The
  // previous implementation maintained two branches (regex-match the
  // `+08:00` literal vs. Intl.DateTimeFormat for everything else) because
  // a naive `getUTCDate()` shifts the day back when the input is an
  // SGT-midnight literal (P0a follow-up, audit 2026-06-21). Luxon eats
  // both forms via `setZone(SGT)` — one path, one bug class eliminated
  // by construction.
  const sgtDateComponents = (iso: string): { yyyy: string; mm: string; dd: string } => {
    return sgtDateParts(fromISO(iso));
  };

  const toEnrich = inserts.filter((e) => e.source_url != null).slice(0, MAX_DETAIL_FETCHES);
  // Series pages split into one row per match (see step 2b). Collected here
  // and applied after the loop, so `inserts` is not reshaped mid-iteration.
  const matchSplits = new Map<ScraperEvent, ScraperEvent[]>();
  // The days of each run whose panel gives no clock, and their clocks from its Event
  // Time card. Settled after the last step that can read an hour.
  const clocklessRuns = new Map<
    ScraperEvent,
    { days: string[]; clocks: ReturnType<typeof kallangRunClocks> }
  >();

  if (toEnrich.length > 0) {
    console.log(`[sportshub] Fetching detail pages for ${toEnrich.length} events...`);
    for (let i = 0; i < toEnrich.length; i += DETAIL_BATCH_SIZE) {
      const batch = toEnrich.slice(i, i + DETAIL_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (event) => {
          if (!event.source_url) return;
          try {
            const res = await politeFetch(event.source_url, {
              headers: { "User-Agent": SGTODAY_UA },
            });
            if (!res.ok) {
              // A 403 and a page that genuinely carries no panel are otherwise
              // byte-identical outcomes, and they need opposite fixes — a new
              // egress IP vs new selectors. heritage.sg cost 41 days to that
              // exact ambiguity (CLAUDE.md: never swallow a fetch failure).
              recordFetchFailure({
                source: "sportshub",
                url: event.source_url,
                status: res.status,
              });
              return;
            }
            const html = await res.text();

            // 1. Date enrichment (always). The card date sometimes drifts
            //    from the actual schedule (audit 2026-05-01: Dragon Boat
            //    Sprint off by 1 day, PGL Major off by 3 days). When the
            //    detail page provides clear evidence (JSON-LD or labelled
            //    "Date:" prose) and the date differs from the card by at
            //    least 1 day, replace it. Time component of start_time is
            //    preserved so subsequent time enrichment still has a valid
            //    base.
            const detailDate = extractKallangDate(html);
            if (detailDate) {
              // Compare day-level dates between the listing card and the
              // detail page. The card may be an SGT-offset literal at
              // midnight, in which case the previous `getUTCDate()` path
              // shifted to the previous calendar day; Luxon's `setZone`
              // keeps the comparison in SGT regardless.
              const cardSgt = fromISO(event.start_time).setZone(SGT).startOf("day");
              const detailSgt = DateTime.fromISO(detailDate.start, { zone: SGT }).startOf("day");
              const dayDiff = Math.abs(detailSgt.diff(cardSgt, "days").days);
              if (dayDiff >= 1) {
                event.start_time = mergeDateWithTime(event.start_time, detailDate.start);
                event.end_time = detailDate.end
                  ? mergeDateWithTime(event.end_time ?? event.start_time, detailDate.end)
                  : null;
                console.log(
                  `[sportshub] Date corrected for "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
              }
            }

            // 1b. Event Information panel — the AUTHORITATIVE schedule.
            //
            // Measured over all 31 live detail pages (2026-08-26) the card's
            // machine `dates[]` is wrong on ~10%, and the panel is right every
            // time: BIGBANG dates[] said 2027-02-20 for a 17 Oct 2026 show;
            // Fan Swap Zone's dates[] put 28/29 Nov in OCTOBER and dropped
            // 20 Dec; Pickleball's carried two long-expired May days. The panel
            // also holds the only clock time on the page — `dates[]` has no such
            // field, which is why multi-date events rendered at a midnight
            // placeholder (8:00 am once shown in SGT).
            //
            // ADD, not replace: `dates[]` stays the fallback for any page whose
            // panel does not parse, so the existing prose-drift corrections
            // (Power Station, Pokémon RUN) are untouched. A null here means "no
            // opinion", never "no dates" — and it has already been reported to
            // the digest by the parser itself.
            // NOTE: this block must NOT return — price extraction (step 2) and
            // time enrichment (step 3) still have to run below. `panelResolved`
            // records that the schedule is already authoritative so step 3 does
            // not overwrite a panel time with a doors-open guess.
            // #61 — read the ticket-release ladder out of the SAME html the
            // date/price enrichment already fetched, so this adds ZERO
            // upstream requests. Only the SIGNATURE is stashed here; the
            // extraction itself runs after the loop, because the gate depends
            // on `start_time`, which this loop is still rewriting.
            //
            // Order is load-bearing: carousel cut and escaped-duplicate strip
            // are HTML-layer, then text. Reversed, both are inert.
            const onSaleBody = detailToText(dropEscapedDataLayer(dropPromoCarousels(html)));
            const onSaleSig = onsaleSignature(onSaleBody);
            // Warns ONLY when the signature drops markers the body carries —
            // never on an empty signature, which 21% of pages legitimately
            // produce and which would pin a warning into every digest subject.
            assertSignatureConsistent(onSaleBody, onSaleSig, event.source_url ?? undefined);
            if (onSaleSig) event._pendingOnSaleText = onSaleSig;

            const panel = extractKallangDatesPanel(html);
            let panelResolved = false;
            if (panel && panel.dates.length > 0) {
              panelResolved = panel.startTime !== null;
              const first = panel.dates[0];
              const last = panel.dates[panel.dates.length - 1];
              const time = panel.startTime ?? "00:00";
              event.start_time = `${first}T${time}:00+08:00`;
              // 🚨 NEVER synthesise an end time. This used to pad a
              // contiguous run's last day with `?? "23:59"`, which put
              // "8:00 pm – 11:59 pm" on the live site for The Weeknd's
              // "2 - 3 Oct 2026" — two separate 8pm shows, advertised as 52
              // continuous hours. Real Kallang concert panels carry no
              // icon-clock entry AT ALL (verified on the live Avenged
              // Sevenfold and The Weeknd pages 2026-09-04), so upstream
              // publishes no end time for a concert and 9 of 24 future rows
              // had a fabricated one. A null end is already the normal case
              // here (12 of 24) and the UI renders a bare start time for it,
              // which is honest. When the panel DOES state hours they are
              // used, for one day or a span alike.
              event.end_time = panel.endTime
                ? `${panel.dates.length > 1 && panel.contiguous ? last : first}T${panel.endTime}:00+08:00`
                : null;

              // A contiguous run WITH a clock time is a series of separate
              // performances, not one continuous event: "Sat & Sun, 6 & 7 Mar"
              // at 6PM is two shows. Treated as a span it advertised ~52
              // continuous hours, and once the fabricated 23:59 end was
              // removed it kept only night 1 — BIGBANG, Westlife and Stray
              // Kids each lost a night from the site. A run with NO clock time
              // stays a span, because that is a genuine multi-day event (a
              // fair, a race, the 23-day National Stadium Experience).
              const timedRun = panel.dates.length > 1 && panel.startTime !== null;

              if (panel.dates.length > 1 && (!panel.contiguous || timedRun)) {
                // Non-contiguous, or contiguous-but-timed: a first->last span
                // would invent availability the venue never claimed (or merge
                // separate performances), so it becomes a series.
                event.is_recurring = true;
                // Same rule: the span exists only to bound the series, so it
                // ends on the last listed DAY, not at a made-up clock time.
                event.end_time = panel.endTime ? `${last}T${panel.endTime}:00+08:00` : null;
                event._pendingOccurrences = panel.dates.map((date) => ({
                  date,
                  ...(panel.startTime ? { start_time: panel.startTime } : {}),
                  ...(panel.endTime ? { end_time: panel.endTime } : {}),
                }));
              } else if (panel.dates.length > 1) {
                // Contiguous run: keep it a span. Clear any card-derived
                // occurrence list so the two cannot disagree.
                event.is_recurring = false;
                delete event._pendingOccurrences;
                clocklessRuns.set(event, {
                  days: panel.dates,
                  clocks: kallangRunClocks(html, panel.dates),
                });
              }
            }

            // 2. Price extraction (always).
            // Prose first — "Price S$248 - S$388" — then the category TABLE.
            //
            // #61: the prose extractor returns null on BTS, BIGBANG, Jay Chou,
            // The Weeknd and Anirudh, and 0 of the 10 nearest future music
            // events carried a price, while the BTS page plainly lists seven
            // categories from S$148 to S$388 in an HTML table no prose pattern
            // can read. The table reader is a SIBLING rather than a widening
            // of the prose one, whose 2026-04-29 fee-context audit is left
            // untouched.
            //
            // Prose keeps priority: when a page states a headline range it is
            // the editor's own summary, whereas the table is every seat
            // category and can include restricted-view or package tiers.
            const price = extractKallangPrice(html) ?? extractKallangPriceTable(html);
            if (price) {
              event.price_min = price.min;
              event.price_max = price.max;
              event.currency = price.currency;
            }

            // 2b. Per-match split (ADDED 2026-11-06, owner decision). A page
            // whose price table has one column per dated match (Mizuho Blue
            // Challenge: three match days, S$28–S$188 vs S$98–S$888) becomes
            // one row per match with its own id, start and price — the
            // series-wide min/max above is a range no single match has.
            // Single-event pages (a two-column Category | Price table, or no
            // table) return null here and continue unchanged. The split rows
            // carry their own per-day kick-off times, so step 3 must not run:
            // it would stamp the first match's time on the whole series.
            const split = splitKallangSeries(event, html, panel);
            if (split) {
              matchSplits.set(event, split);
              console.log(
                `[sportshub] Split "${event.title?.slice(0, 40)}" into ${split.length} per-match rows`,
              );
              return;
            }

            // 3. Time enrichment (only when start_time has no time component).
            // A panel-supplied time is authoritative — the panel states the
            // event's own hours, whereas the strategies below fall back to
            // doors-open prose that has drifted before (G.E.M. audit).
            if (panelResolved || !needsTime(event)) return;

            // Strategy -1: JSON-LD startDate (full ISO instant). Coh CMS
            // always emits a structured Event/MusicEvent/SportsEvent node
            // with the canonical schedule; the visible "Event time:" label
            // is editor-typed and occasionally drifts (G.E.M. audit
            // 2026-05-21 — JSON-LD said 20:00, page label said 19:30, real
            // ticket schedule was 20:00). Prefer JSON-LD when it provides
            // a time component; fall through to prose strategies otherwise.
            const jsonLdInstant = extractKallangJsonLdInstant(html);
            if (jsonLdInstant) {
              event.start_time = jsonLdInstant.start;
              if (jsonLdInstant.end) event.end_time = jsonLdInstant.end;
              console.log(
                `[sportshub] Enriched from JSON-LD "${event.title?.slice(0, 40)}" → ${event.start_time}`,
              );
              return;
            }

            // Strategy -0.5 (ADDED 2026-08-24, AEM rebuild): the labelled
            // `tkg-text-card` "Event Time" panel. This is the ONLY structural
            // time signal left on the new detail pages — JSON-LD is gone —
            // and it must run AHEAD of the prose strategies below, which read
            // an unbounded character window and can therefore pick up a clock
            // time belonging to a NEIGHBOURING panel (Doors Open, Language, …)
            // on the AEM template. The prose strategies are left untouched as
            // the fallback for any page shape this reader declines.
            //
            // It takes the first clock of the card, which can belong to another night of
            // a run. A card that is read by night has the clock of the first night, if any.
            const run = clocklessRuns.get(event);
            if (run?.clocks?.size) {
              const clock = run.clocks.get(run.days[0])?.[0] ?? "00:00";
              event.start_time = `${run.days[0]}T${clock}:00+08:00`;
              return;
            }
            const panelTime = extractKallangTextCardTime(html);
            if (panelTime) {
              const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
              const hh = String(panelTime.hour).padStart(2, "0");
              const mi = String(panelTime.minute).padStart(2, "0");
              event.start_time = `${yyyy}-${mm}-${dd}T${hh}:${mi}:00+08:00`;
              console.log(
                `[sportshub] Enriched from Event Time panel "${event.title?.slice(0, 40)}" → ${event.start_time}`,
              );
              return;
            }

            // AEM pages get NO prose fallback. The strategies below scan an
            // unbounded/200-char text window and were written for the old
            // Drupal template, where doors and show time sat adjacent in one
            // sentence ("DOORS OPEN TIME: 6:30 PM. Show starts at 7:30 PM" —
            // still covered by their own tests). On the AEM template each fact
            // is its OWN card, so that window spills into the next panel and
            // Strategy 1 returns a clock time belonging to a different field:
            // an empty "Event Time" card between "Doors Open Time" 6PM and a
            // "Language" card reading 8PM yields a confident, wrong 20:00.
            //
            // This is an ADDED guard rather than an edit to the Strategy 1
            // regex (CLAUDE.md ADD-only discipline): the regex is correct for
            // the markup it was written against, and the two tests pinning it
            // stay green. On an AEM page the structural reader above is the
            // only trustworthy signal, so its "no" is final and the event
            // falls through to the DeepSeek backstop — which is the honest
            // outcome. A wrong time is worse than an unresolved one:
            // unresolved is visible in the digest and repairable, wrong is
            // neither.
            if (/tkg-text-card__title/i.test(html)) return;

            const text = html.replace(/<[^>]+>/g, " ");

            // Strategy 0: "Event Time: XPM" or "Show Time: XPM"
            const eventTimeMatch = text.match(
              /(?:event|show)\s+time[:\s]+(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i,
            );
            if (eventTimeMatch) {
              let h = parseInt(eventTimeMatch[1], 10);
              const minMatch = eventTimeMatch[1].match(/[.:](\d{2})/);
              const min = minMatch ? parseInt(minMatch[1], 10) : 0;
              const pm = eventTimeMatch[2].toUpperCase() === "PM";
              if (pm && h !== 12) h += 12;
              if (!pm && h === 12) h = 0;
              if (h <= 23 && min <= 59) {
                const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+08:00`;
                console.log(
                  `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
                return;
              }
            }

            // Strategy 1: Look for "DOORS OPEN TIME" section — the SECOND time after it is show time
            // TODO: Known issue — when a detail page lists multiple shows (e.g. Xinyao concerts),
            // Strategy 1 picks up the first show's time and applies it to all events. Fixing this
            // requires matching the specific event title within the detail page's show listing.
            const doorSection = text.match(/DOORS?\s+OPEN\s+TIME[\s\S]{0,200}/i);
            if (doorSection) {
              const times = doorSection[0].match(/(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/gi);
              // Second time is typically the show start (first is doors)
              const showTime = times && times.length >= 2 ? times[1] : times?.[0];
              if (showTime) {
                const m = showTime.match(/(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)/i);
                if (m) {
                  let h = parseInt(m[1], 10);
                  const min = m[2] ? parseInt(m[2], 10) : 0;
                  const pm = m[3]?.toUpperCase() === "PM";
                  if (pm && h !== 12) h += 12;
                  if (!pm && h === 12) h = 0;
                  if (h > 23 || min > 59) return; // invalid time, skip
                  const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                  event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+08:00`;
                  console.log(
                    `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                  );
                  return;
                }
              }
            }

            // Strategy 2: Look for daily operating hours like "11:00AM - 10:00PM"
            const hoursMatch = text.match(
              /(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)\s*[-–]\s*(\d{1,2}(?:[.:]\d{2})?)\s*(AM|PM)/i,
            );
            if (hoursMatch) {
              const parseHM = (raw: string, mer: string) => {
                const parts = raw.split(/[.:]/);
                let h = parseInt(parts[0], 10);
                const min = parts[1] ? parseInt(parts[1], 10) : 0;
                if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
                if (mer.toUpperCase() === "AM" && h === 12) h = 0;
                return { h, min };
              };
              const open = parseHM(hoursMatch[1], hoursMatch[2]);
              const close = parseHM(hoursMatch[3], hoursMatch[4]);
              if (open.h <= 23 && close.h <= 23) {
                const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
                event.start_time = `${yyyy}-${mm}-${dd}T${String(open.h).padStart(2, "0")}:${String(open.min).padStart(2, "0")}:00+08:00`;
                // Set end_time = series end date + daily closing time
                if (event.end_time) {
                  const { yyyy: eYyyy, mm: eMm, dd: eDd } = sgtDateComponents(event.end_time);
                  event.end_time = `${eYyyy}-${eMm}-${eDd}T${String(close.h).padStart(2, "0")}:${String(close.min).padStart(2, "0")}:00+08:00`;
                }
                console.log(
                  `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
                );
                return;
              }
            }

            // Strategy 3: Look for "at Xpm" in event description
            const descMatch = text.match(
              /(?:held|scheduled|happening)\s+(?:at|on)\s+\w[^.]*?at\s+(\d{1,2}(?:[.:]\d{2})?)\s*(am|pm)/i,
            );
            if (descMatch) {
              let h = parseInt(descMatch[1], 10);
              const pm = descMatch[2].toLowerCase() === "pm";
              if (pm && h !== 12) h += 12;
              if (!pm && h === 12) h = 0;
              const { yyyy, mm, dd } = sgtDateComponents(event.start_time);
              event.start_time = `${yyyy}-${mm}-${dd}T${String(h).padStart(2, "0")}:00:00+08:00`;
              console.log(
                `[sportshub] Enriched "${event.title?.slice(0, 40)}" → ${event.start_time}`,
              );
            }
          } catch (err) {
            // Network/timeout failures were dropped here too, so a dead detail
            // endpoint looked exactly like a healthy quiet one.
            recordFetchFailure({
              source: "sportshub",
              url: event.source_url ?? undefined,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }),
      );
    }
  }

  // Replace each split series row with its per-match rows. The series id is
  // then no longer produced, so `reportAbandonedRows` below flags the row
  // already stored under it, and `scripts/retire-abandoned-rows.ts` can retire
  // it (it reads upstream through `readSportsHubLiveListing`, which applies the
  // same split).
  if (matchSplits.size > 0) {
    const expanded = inserts.flatMap((e) => matchSplits.get(e) ?? [e]);
    inserts.length = 0;
    // A derived `<slug>-<date>` id could in principle equal another listing
    // slug; the first row keeps it, as `collect` does for the listing itself.
    const ids = new Set<string>();
    for (const e of expanded) {
      if (ids.has(e.source_id)) continue;
      ids.add(e.source_id);
      inserts.push(e);
    }
  }

  // Deferred DeepSeek fallback (audit 2026-06-23). Detail enrichment above is
  // the authoritative time source for sportshub; only events it could NOT
  // resolve — still at a date-only midnight placeholder — fall through to
  // applyDateAutoFix. This is what keeps the daily digest free of midnight
  // snapshots + I8 rule-rejection noise for concerts whose real time the
  // detail JSON-LD already supplied.
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining unresolved concert.
  const autoFixTargets = inserts.filter(
    (event) => event.raw_date_text && needsTimeEnrichment(event.start_time),
  );
  await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, (event) =>
    applyDateAutoFix(event, "sportshub"),
  );

  // Without an end the site lists a run on its first day only. With an hour from
  // another card or DeepSeek, each day is its own show, as `timedRun` above has it
  // for the panel's own hour (#516). Without one it is a single run that ends on
  // its last day, at SGT midnight, how a bare date is stored (#499).
  for (const [event, { days, clocks }] of clocklessRuns) {
    const lastDay = days[days.length - 1];
    const end = event.end_time;
    // DeepSeek ends a run on its last day at midnight. That is a bare date, not an hour.
    const noEndHour = !end || (extractTimeFromISO(end) === null && sgtDate(end) === lastDay);
    if (!noEndHour || sgtDate(event.start_time) !== days[0]) continue;

    const own = extractTimeFromISO(event.start_time) ?? "00:00";
    // A card that contradicts the event's own clock is not trusted for the other nights.
    if (clocks?.get(days[0])?.includes(own) === false) clocks.clear();
    const shows = days.flatMap((date, i) =>
      (clocks?.get(date) ?? [clocks && i > 0 ? "00:00" : own]).map((start_time) => ({
        date,
        start_time,
      })),
    );
    event.start_time = `${days[0]}T${shows[0].start_time}:00+08:00`;
    if (shows.every((show) => show.start_time === "00:00")) {
      event.end_time = `${lastDay}T00:00:00+08:00`;
    } else {
      event.end_time = null;
      event.is_recurring = true;
      event._pendingOccurrences = shows;
    }
  }

  // #61 — ticket-release extraction.
  //
  // 🚨 HERE, NOT IN THE DETAIL LOOP. `event.start_time` is assigned EIGHT
  // times inside that loop — :585 (card drift), :638 (Dates panel), :709
  // (JSON-LD), :730 (text card), :773/:800/:826/:849 (prose scans) — and once
  // more by `applyDateAutoFix` just above. The listing card's date can be four
  // months wrong (BIGBANG's `dates[]` said 2027-02-20 for a 17 Oct 2026 show),
  // so gating mid-loop reads a value that has not settled.
  //
  // Note this is an argument, not something today's fixtures prove: on the
  // current listing an earlier drift correction happens to fix the date before
  // the signature is stashed, so both placements pass. The hazard is real
  // regardless of whether a fixture exposes it.
  //
  // Category is safe to read either side — it is assigned at parse time.
  //
  // The main path is a regex over the stashed signature and costs nothing; the
  // DeepSeek fallback only fires for label-free prose (1 of 8 sampled pages),
  // so `mapWithConcurrency` here is about bounding that rare case rather than
  // the common one.
  const onSaleTargets = inserts.filter(
    (event) =>
      event._pendingOnSaleText &&
      event.category?.includes("music") &&
      fromISO(event.start_time) > DateTime.now().setZone(SGT),
  );

  if (toEnrich.length >= MAX_DETAIL_FETCHES) {
    // Never let a cap silently truncate coverage (CLAUDE.md). Today the
    // listing is well under 100, but a growing listing would quietly stop
    // extracting release times for everything past the cutoff.
    recordStructureWarning({
      source: "sportshub",
      selector: "MAX_DETAIL_FETCHES",
      detail: `detail-page cap reached (${toEnrich.length}); on-sale extraction is truncated`,
    });
  }

  await mapWithConcurrency(onSaleTargets, DEEPSEEK_CONCURRENCY, async (event) => {
    try {
      const result = await extractOnSale("sportshub", event._pendingOnSaleText!, {
        title: event.title,
        sourceId: event.source_id,
        url: event.source_url ?? undefined,
      });
      if (result.onSaleAt) event.on_sale_at = result.onSaleAt;
      if (result.tiers.length > 0 && onSaleTiersColumnEnabled()) {
        event.on_sale_tiers = result.tiers;
      }
    } catch (err) {
      // A release time we could not read is a missing badge; letting this
      // throw would abort the scrape and lose the whole batch.
      console.error(
        `[sportshub] on-sale extraction failed for "${event.title?.slice(0, 40)}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  });

  // Generate occurrences for recurring events
  for (const event of inserts) {
    if (
      shouldGenerateOccurrences({
        source: event.source,
        start_time: event.start_time,
        end_time: event.end_time,
        raw_date_text: event.raw_date_text,
      })
    ) {
      const scheduleText = event.raw_date_text ?? "";
      event.is_recurring = true;
      event.recurrence_pattern = scheduleText;

      const parsed = parseOccurrenceText(scheduleText, scheduleText, "sportshub");
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? sgtDate(event.start_time);
        const endDate =
          parsed.endDate ??
          (event.end_time ? lastSessionDate(event.start_time, event.end_time) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
          slots: parsed.slots,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  const { created, updated } = await upsertEvents(inserts, {
    afterWrite: (written) => persistPendingOccurrences("sportshub", written),
  });

  // Upstream can change how it generates slugs, and `UNIQUE(source, source_id)`
  // treats a slug as a permanent identity — so such a change orphans the old
  // rows while they keep `status: "active"` and a future start_time, i.e. they
  // stay on the site and are never updated again. That happened here on
  // 2026-08-24 and was found only by accident 71 days later. Runs after the
  // upsert so this run's ids are already persisted and cannot be flagged.
  // A run fed by a fallback parser skips it: its href ids would name every
  // stored row as a slug change (#242).
  const seenIds = new Set([...inserts.map((e) => e.source_id), ...unwritten]);
  await reportAbandonedRows(
    "sportshub",
    seenIds,
    { read: fromBlob > 0 ? 1 : 0, total: 1, unit: "AEM cardListing blob" },
    new Set(unwritten),
  );

  return { found: inserts.length, created, updated };
}

/**
 * The CURRENT set of sportshub ids upstream, as the scraper would produce them
 * — for `scripts/retire-abandoned-rows.ts`.
 *
 * 🚨 The listing alone is not enough since the per-match split (2026-11-06):
 * the listing still carries the SERIES slug, so a listing-only reader keeps
 * the stale series row "seen" and the cleanup can never retire it. So each
 * detail page is fetched and the same `splitKallangSeries` applied. Shares the
 * scraper's parser and splitter on purpose: a second implementation would
 * produce a different id set, and every difference is a wrongly-retired row.
 *
 * Fails safe: a detail page that cannot be fetched keeps its LISTING id, so a
 * 403 can only make a row look live (not retired), never abandoned. A failed
 * listing fetch throws — an empty listing would make every row look abandoned.
 * A card with no dates yet is seen but not live (`UpstreamListing`).
 */
export async function readSportsHubLiveListing(): Promise<UpstreamListing> {
  const res = await politeFetch(EVENTS_URL, {
    headers: {
      "User-Agent": SGTODAY_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) throw new Error(`upstream listing returned HTTP ${res.status}`);
  const unwritten: string[] = [];
  const events = parseCardListingJson(await res.text(), unwritten);
  // A blob that yields no event is a parser break, and the scrape skips its
  // check on one. Return nothing so the cleanup still refuses it.
  if (events.length === 0) return { seenIds: new Set(), live: [] };

  const live: LiveListing[] = [];

  for (let i = 0; i < events.length; i += DETAIL_BATCH_SIZE) {
    const batch = events.slice(i, i + DETAIL_BATCH_SIZE);
    const expanded = await Promise.all(
      batch.map(async (event): Promise<ScraperEvent[]> => {
        if (!event.source_url) return [event];
        try {
          const detail = await politeFetch(event.source_url, {
            headers: { "User-Agent": SGTODAY_UA },
          });
          if (!detail.ok) {
            console.warn(
              `[sportshub] detail HTTP ${detail.status} for ${event.source_id} — keeping its listing id`,
            );
            return [event];
          }
          const html = await detail.text();
          return splitKallangSeries(event, html, extractKallangDatesPanel(html)) ?? [event];
        } catch (err) {
          console.warn(
            `[sportshub] detail fetch failed for ${event.source_id} — keeping its listing id: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return [event];
        }
      }),
    );
    for (const e of expanded.flat()) live.push({ source_id: e.source_id, title: e.title });
  }
  return { seenIds: new Set([...live.map((l) => l.source_id), ...unwritten]), live };
}
