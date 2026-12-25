/**
 * What sentosa's two listings say about an event, as our row: the eventlisting API, and the
 * `__JSS_STATE__` of the events page, which a run reads when the API gives no event.
 */
import type { ScraperEvent } from "@sg-today/types";
import { parseSentosaDate, parseSentosaEnd } from "./sentosa.js";

const BASE_URL = "https://www.sentosa.com.sg";

// P2b (audit 2026-06-21): phrase-anchored free-admission detection.
// The previous `descLower.includes("free")` was too loose — it fired on
// "free shipping", "feel free", "stress-free", "carefree". Three real
// audit events ("Movies by the Beach", "Movies by the Beach: Family Fest",
// "Coastes: Fun on the Beach") use phrases like "Free entry, no
// pre-bookings required" and "All activities are complimentary". This
// regex matches those phrasings and rejects the false-positive tokens.
// Anchored on word boundaries + a required following keyword so bare
// occurrences of "free" no longer trigger.
const SENTOSA_FREE_ADMISSION_REGEX =
  /\b(?:free\s+(?:admission|entry|event|movie|to\s+attend)|no\s+(?:ticket|charge|pre-?booking)s?\s+(?:required|needed)|complimentary)\b/i;

/**
 * Detect free admission from event prose. Returns true when the description
 * carries an explicit free-entry phrase. See `SENTOSA_FREE_ADMISSION_REGEX`
 * for the matched phrasings.
 */
function detectSentosaFreeAdmission(...parts: (string | null | undefined)[]): boolean {
  const haystack = parts.filter(Boolean).join(" ");
  return SENTOSA_FREE_ADMISSION_REGEX.test(haystack);
}

interface SentosaLocation {
  name: string;
}

interface SentosaCategory {
  name: string;
}

/** An event of the eventlisting API. */
export interface SentosaEvent {
  id: string;
  eventName: string;
  imageUrl: string;
  startDate: string;
  endDate: string;
  description: string;
  locations: SentosaLocation[];
  categories: SentosaCategory[];
  detailPageUrl: string;
}

interface JssField<T = string> {
  value?: T;
  src?: string;
  href?: string;
  text?: string;
}

/** An event of the listing that the events page embeds. */
export interface JssEventItem {
  // Nested Sitecore JSS shape (legacy)
  fields?: {
    eventName?: JssField;
    title?: JssField;
    description?: JssField;
    startDate?: JssField;
    endDate?: JssField;
    image?: JssField;
    imageUrl?: JssField;
    ctaLink?: JssField;
    detailPageUrl?: JssField;
    isFree?: JssField<boolean>;
    eventId?: JssField;
    id?: JssField;
    categories?: Array<{ fields?: { name?: JssField } }>;
    locations?: Array<{ fields?: { name?: JssField } }>;
  };
  id?: string;
  // Flat shape used by Sentosa's 2026 JSS layout — same fields without the
  // `{ value: ... }` wrapper. The 2026-05 audit found several fields ship as
  // `string[]` (single-element) rather than `string`; firstString() unwraps.
  eventName?: string;
  title?: string;
  description?: string;
  startDate?: string | string[];
  endDate?: string | string[];
  imageUrl?: string | string[];
  detailPageUrl?: string | string[];
  isFree?: boolean;
  locations?: Array<{ name?: string; fields?: { name?: JssField } } | string>;
  categories?: Array<{ name?: string; fields?: { name?: JssField } } | string>;
}

export interface JssComponent {
  componentName?: string;
  fields?: {
    eventsResults?: {
      events?: JssEventItem[];
      /** How many the listing holds; the page embeds only its first page. */
      resultCount?: unknown;
    };
  };
  placeholders?: Record<string, JssComponent[]>;
}

/**
 * `resultCount` as a whole number, or `null` when it is missing or not one.
 * The JSS payload already ships fields in shapes other than the declared ones
 * (see `firstString`), so a numeric string is read too.
 */
export function parseResultCount(raw: unknown): number | null {
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

// Sentosa's JSS payload ships several fields as `string[]` instead of the
// `string` shape the types claim — e.g. `detailPageUrl: ["https://…"]`,
// `locations: ["Sentosa Cove"]`, `categories: ["LIFESTYLE"]`. Calling
// `.startsWith` on the array crashes the whole fallback. Coerce defensively.
function firstString(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    for (const item of v) {
      if (typeof item === "string" && item.length > 0) return item;
    }
  }
  return null;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function findEventListingComponent(components: JssComponent[]): JssComponent | null {
  for (const comp of components) {
    if (comp.componentName === "EventListing") return comp;
    if (comp.placeholders) {
      for (const nested of Object.values(comp.placeholders)) {
        const found = findEventListingComponent(nested);
        if (found) return found;
      }
    }
  }
  return null;
}

// Sentosa's JSS payload comes in two shapes:
//   - legacy: `item.fields.eventName.value` (Sitecore JSS field wrapper)
//   - 2026: `item.eventName` (flat). Audit 2026-04-29 found the live
//     site only emits the flat shape; we read both for safety.
export const jssId = (item: JssEventItem) => item.id ?? item.fields?.eventId?.value;
export const jssTitle = (item: JssEventItem) =>
  item.fields?.eventName?.value?.trim() ??
  item.fields?.title?.value?.trim() ??
  item.eventName?.trim() ??
  item.title?.trim();
export const jssStart = (item: JssEventItem) =>
  firstString(item.fields?.startDate?.value ?? item.startDate);
export const jssEnd = (item: JssEventItem) =>
  firstString(item.fields?.endDate?.value ?? item.endDate);

/** One event of the page's listing, or null when it has no id, title or day. */
export function jssItemToEvent(item: JssEventItem): ScraperEvent | null {
  const f = item.fields ?? {};
  const sourceId = jssId(item);
  const title = jssTitle(item);
  const startRaw = jssStart(item);
  if (!sourceId || !title || !startRaw) return null; // `reportMissingFields` names it.

  const rawDescriptionHtml = f.description?.value ?? item.description ?? null;
  const rawDescription = rawDescriptionHtml ? stripHtml(rawDescriptionHtml).slice(0, 500) : null;
  const isFree = detectSentosaFreeAdmission(rawDescriptionHtml, title);

  const endRaw = jssEnd(item);
  const startTime = parseSentosaDate(startRaw, title);
  if (startTime === null) return null; // The digest names it.
  const endTime = endRaw ? parseSentosaEnd(endRaw, title, startTime) : null;

  const rawImage = firstString(f.image?.src ?? f.imageUrl?.value ?? item.imageUrl);
  const imageUrl = rawImage
    ? rawImage.startsWith("http")
      ? rawImage
      : `${BASE_URL}/${rawImage.replace(/^\//, "")}`
    : null;

  // 2026-05 audit: `item.detailPageUrl` is `string[]` in the live payload,
  // not `string`. firstString() unwraps both shapes; values are also
  // sometimes already absolute URLs, so skip BASE_URL when they are.
  const detailPath = firstString(f.ctaLink?.href ?? f.detailPageUrl?.value ?? item.detailPageUrl);
  const sourceUrl = detailPath
    ? /^https?:\/\//i.test(detailPath)
      ? detailPath
      : `${BASE_URL}${detailPath.startsWith("/") ? "" : "/"}${detailPath}`
    : null;

  const venueFirst = item.locations?.[0];
  const venueHint =
    f.locations?.[0]?.fields?.name?.value ??
    (typeof venueFirst === "string"
      ? venueFirst
      : (venueFirst?.name ?? venueFirst?.fields?.name?.value ?? "")) ??
    "";
  const categoryFirst = item.categories?.[0];
  const categoryHint =
    f.categories?.[0]?.fields?.name?.value ??
    (typeof categoryFirst === "string"
      ? categoryFirst
      : (categoryFirst?.name ?? categoryFirst?.fields?.name?.value ?? "")) ??
    "";

  return {
    title,
    description: rawDescription,
    start_time: startTime,
    end_time: endTime,
    _categoryHint: [venueHint, categoryHint].filter(Boolean).join(" "),
    is_free: isFree,
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: imageUrl,
    source: "sentosa",
    source_id: sourceId,
    source_url: sourceUrl,
  } satisfies ScraperEvent;
}

/** One event of the eventlisting API, or null when it has no title or day. */
export function apiEventToEvent(ev: SentosaEvent): ScraperEvent | null {
  if (!ev.eventName || !ev.startDate) return null; // `reportMissingFields` names it.
  const startTime = parseSentosaDate(ev.startDate, ev.eventName);
  if (startTime === null) return null; // The digest names it.
  const rawDescription = stripHtml(ev.description ?? "").slice(0, 500) || null;
  const isFree = detectSentosaFreeAdmission(ev.description, ev.eventName);

  const sourceUrl = ev.detailPageUrl
    ? `${BASE_URL}${ev.detailPageUrl.startsWith("/") ? "" : "/"}${ev.detailPageUrl}`
    : null;

  const venueHint = ev.locations?.[0]?.name ?? "";
  const categoryHint = ev.categories?.[0]?.name ?? "";

  return {
    title: ev.eventName,
    description: rawDescription,
    start_time: startTime,
    end_time: ev.endDate ? parseSentosaEnd(ev.endDate, ev.eventName, startTime) : null,
    _categoryHint: [venueHint, categoryHint].filter(Boolean).join(" "),
    is_free: isFree,
    is_sold_out: false,
    ticket_url: sourceUrl,
    image_url: ev.imageUrl || null,
    source: "sentosa",
    source_id: ev.id,
    source_url: sourceUrl,
  } satisfies ScraperEvent;
}
