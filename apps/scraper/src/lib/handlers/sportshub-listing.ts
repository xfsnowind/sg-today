/**
 * The Kallang's event listing: the row of each show in it, and the names of the shows on
 * a page of cards. The requests are in `sources/sports-hub.ts`.
 *
 * Since the site was rebuilt on Adobe AEM (2026-08-24), its `cardListing` component
 * server-renders the WHOLE event list as an HTML-escaped JSON blob in its `data-props`
 * attribute:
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
 *  - There is NO pagination — the blob is the whole list.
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
 */
import { DateTime } from "luxon";
import type { ScraperEvent } from "@sg-today/types";
import { categorizeEvent } from "../category/categorize.js";
import { ymdIfReal, ymdOrReport } from "../dates/date-utils.js";
import { SGT } from "../dates/sgt-time.js";
import {
  htmlToText,
  resolveUrl as resolveHref,
  slugFromUrl,
  stripHtmlTags,
} from "../fetch/html-utils.js";
import type { LiveListing } from "../store/abandoned-rows.js";
import { truncateWellFormed } from "../store/well-formed-text.js";

export const BASE_URL = "https://www.thekallang.com.sg";

function resolveUrl(href: string): string {
  return resolveHref(href, BASE_URL);
}

/** The id of a show: `/en/things-to-do/events/good-pet-fair.html` is `good-pet-fair`. */
function slugFromHref(href: string, title: string): string {
  return slugFromUrl(resolveUrl(href).replace(/\.html$/i, ""), title);
}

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
      // A malformed blob must not take the run down — the caller reports it.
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
            unwrittenByPath.set(
              resolveUrl(card.webDetailPath),
              slugFromHref(card.webDetailPath, title),
            );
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
  const listed = Array.isArray(card.dates)
    ? [
        ...new Set(
          card.dates.filter((d): d is string => typeof d === "string" && ISO_DAY_RE.test(d)),
        ),
      ].sort()
    : [];
  const days = realDays(listed, title);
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
  const rawDesc =
    typeof card.description === "string" ? stripHtmlTags(card.description).trim() : "";
  const description = withVenue(rawDesc, venue);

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
    // `dates[]` has no clock: SGT midnight is how a bare day is stored (#183).
    start_time: `${startDay}T00:00:00+08:00`,
    end_time: days.length > 1 && contiguous ? `${endDay}T00:00:00+08:00` : null,
    category: categorizeEvent({
      title: `${tagName} ${title}`,
      description,
      source: "sportshub",
      isFree,
    }).categories,
    _categoryHint: tagName,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: imageRaw ? resolveUrl(imageRaw) : null,
    source: "sportshub",
    raw_date_text: displayDate || null,
    source_id: slugFromHref(webDetailPath, title),
    source_url: sourceUrl,
  };

  if (days.length > 1 && !contiguous) {
    event.is_recurring = true;
    event.recurrence_pattern = displayDate || null;
    event.end_time = `${endDay}T00:00:00+08:00`;
    event._pendingOccurrences = days.map((date) => ({ date }));
  }

  return event;
}

/**
 * The days of a card that the calendar has. Postgres refuses another one, and with it every
 * row of the same request (#777). The digest names it, and the show too when no day is left:
 * a card without a day gives no row.
 */
function realDays(listed: string[], title: string): string[] {
  const days = listed.map((day) => day.split("-").map(Number));
  const noneIsReal = !days.some(([y, m, d]) => ymdIfReal(y, m - 1, d));
  const skipped = noneIsReal ? title : undefined;
  const text = `${title}: ${listed.join(", ")}`;
  return days.flatMap(([y, m, d]) => ymdOrReport(y, m - 1, d, text, "sportshub", skipped) ?? []);
}

const MAX_DESCRIPTION = 500;

/**
 * The description of a card. The row names the venue nowhere else, so it stands whole at
 * the end, and a long text is cut to make room for it (#259).
 */
function withVenue(text: string, venue: string): string | null {
  if (!text) return truncateWellFormed(venue, MAX_DESCRIPTION) || null;
  const place = venue ? truncateWellFormed(` (${venue})`, MAX_DESCRIPTION) : "";
  return truncateWellFormed(text, MAX_DESCRIPTION - place.length) + place;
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

/** A show as a card names it. No date is read from a card. */
export type NamedShow = Pick<LiveListing, "source_id" | "title">;

/**
 * The shows that a page names in cards, as the listing did before the site was rebuilt:
 *   <div class="event-card col-lg-4">
 *     <a class="event-card__link" href="/events/slug"><img src="..."></a>
 *     <a class="event-card__title" href="/events/slug">TITLE</a>
 *   </div>
 */
export function showsOnCards(html: string): NamedShow[] {
  const cards = html.matchAll(
    /<div[^>]+class="event-card col[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]+class="event-card col|$)/gi,
  );
  return [...cards].flatMap(([, card]) => {
    const heading = card.match(
      /<a[^>]+class="[^"]*event-card__title[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const link =
      heading ?? card.match(/<a[^>]+class="[^"]*event-card__link[^"]*"[^>]+href="([^"]+)"[^>]*>/i);
    if (!link) return [];
    const title = htmlToText(heading?.[2] ?? "");
    const source_id = slugFromHref(link[1], title);
    return [{ source_id, title: title || source_id }];
  });
}
