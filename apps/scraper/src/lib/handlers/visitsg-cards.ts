/**
 * The all-happenings page of Visit Singapore (visitsg): its card objects, the row
 * each card describes, and the `source_id` that row is stored under.
 */
import type { ScraperEvent } from "@sg-today/types";
import { categorizeEvent } from "../category/categorize.js";
import { stripHtmlTags } from "../fetch/html-utils.js";
import { parseDate } from "./stb.js";
import { venueOf } from "./visitsg-venue.js";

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
export function siteSourceId(value: string): string {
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
export const CARD_MARKER = '"cardTitle_t":';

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

/**
 * The event a card describes, or null when it has no readable start and no
 * venue page to read one from. A card left to its venue page has an empty
 * `start_time` until `enrichFromVenueJsonLd` fills it.
 */
export function cardToEvent(card: VisitSGCard, sourceId: string): ScraperEvent | null {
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
export const linkOf = (card: VisitSGCard): string => card.ctaUrl || card.cardTitle_t!;

/** The site of a link, the same with and without `www.`; undefined for a title or a bare path. */
function siteOf(link: string): string | undefined {
  return /^\s*https?:\/\/(?:www\.)?([^/?#]+)/i.exec(link)?.[1].toLowerCase();
}

/** Whether both links name a site, and not the same one. */
function ofTwoSites(a: string, b: string): boolean {
  const [siteA, siteB] = [siteOf(a), siteOf(b)];
  return siteA !== undefined && siteB !== undefined && siteA !== siteB;
}

export interface StoredCard {
  source_url: string | null;
  title: string;
}

export const hasUnreadableEnd = (card: VisitSGCard): boolean =>
  !!card.eventEndDate && parseDate(card.eventEndDate) === null;

/**
 * The end a card gives. A day its month does not have ("04-31-2027") is that
 * month's last day: with no end, a show that runs for months is listed on its
 * first day only. Null for one that names no month.
 */
export function cardEnd({ eventEndDate }: VisitSGCard): string | null {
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
export function cardSourceIds(cards: VisitSGCard[], stored: Map<string, StoredCard>): string[] {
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
