/**
 * Schema.org Event JSON-LD safe parser with explicit placeholder detection.
 *
 * Why this exists: scrapers used to `as Record<string, unknown>` raw JSON-LD
 * and poke for keys. That cast hides shape drift and lets sentinel dates
 * (`0001-01-01`, `2099-01-01`, multi-year-future midnight ISO blobs) walk
 * straight into the DB — notably the NatGallery 2031-03-02 year-roll bug that
 * survived because the placeholder endDate passed the cast unchecked.
 *
 * Roadmap I2 (docs/audits/event/2026-06-21-improvement-roadmap.md):
 *   `schema-dts` (Google's TypeScript types for schema.org) gives us
 *   discriminated unions for compile-time shape checking. This module pairs
 *   those types with a runtime sanitisation step:
 *
 *   1. Narrow `@type` to a supported Event subclass.
 *   2. Drill into `@graph` / EventSeries `subEvent[]` wrappers.
 *   3. Sanitise startDate / endDate via `looksLikePlaceholderInstant()`.
 *   4. Return a uniform `ParsedEvent` shape with diagnostic `placeholderFlags`.
 *
 * Callers (national-gallery, sports-hub, stb) receive `null` (not-an-event)
 * or a `ParsedEvent` whose date fields are already sanitised — they no
 * longer need to defensively re-validate ISO strings or guess at sentinels.
 *
 * schema-dts is a TYPES-ONLY package: no runtime code. The types below are
 * imported purely so TypeScript flags shape regressions; runtime parsing is
 * pure narrowing.
 */
import type { Event, EventSeries, MusicEvent, SportsEvent, Festival } from "schema-dts";

/** Supported Event-shaped @type strings. `EventSeries` is a parent of an
 *  Event collection (we still parse it so callers can decide how to handle
 *  subEvents). */
export type SupportedEventType =
  | "Event"
  | "EventSeries"
  | "MusicEvent"
  | "SportsEvent"
  | "Festival";

/** Compile-time anchor — schema-dts provides the canonical discriminated
 *  union; we keep this alias so the imported types are not "unused" and so
 *  future widenings (e.g. ExhibitionEvent) get flagged here. */
export type AnyEvent = Event | EventSeries | MusicEvent | SportsEvent | Festival;

/** Diagnostic flags raised during placeholder sanitisation. Each flag means
 *  the corresponding date field has been nulled out in the returned shape. */
export interface PlaceholderFlags {
  /** startDate failed `looksLikePlaceholderInstant` and was nulled. */
  startYearFuture?: true;
  /** endDate failed `looksLikePlaceholderInstant` and was nulled. */
  endYearFuture?: true;
}

/** Normalised offer slice — preserves both the Offer (`price`) and
 *  AggregateOffer (`lowPrice`/`highPrice`) shapes so per-source code can
 *  decide which to use. */
export interface ParsedOffers {
  price?: number;
  lowPrice?: number;
  highPrice?: number;
  priceCurrency?: string;
}

export interface ParsedEvent {
  type: SupportedEventType;
  name: string | null;
  /** ISO string verified to NOT be a placeholder. `null` when the input
   *  carried a sentinel (0001-01-01, >= 2099, etc.) — see placeholderFlags. */
  startDate: string | null;
  /** ISO string verified to NOT be a placeholder. `null` when sentinel. */
  endDate: string | null;
  offers: ParsedOffers | null;
  isAccessibleForFree: boolean | null;
  /** Populated for `EventSeries` nodes; otherwise null. Each subEvent is
   *  itself recursively parsed (with its own placeholderFlags). */
  subEvent: ParsedEvent[] | null;
  placeholderFlags: PlaceholderFlags;
}

const SUPPORTED_TYPES: ReadonlySet<SupportedEventType> = new Set([
  "Event",
  "EventSeries",
  "MusicEvent",
  "SportsEvent",
  "Festival",
]);

/**
 * Returns true when an ISO date string is a placeholder/sentinel rather
 * than a real date. Triggers:
 *   - Empty / unparseable input
 *   - year <= 1 (the `0001-01-01` HeritageFest sentinel)
 *   - year >= 2099 (NatGallery far-future placeholder)
 *   - ISO at SGT midnight (`T00:00:00`) AND >= 365 days in the FUTURE
 *     (catches the NatGallery 2031-03-02 case where the placeholder year is
 *     not 2099 yet but still obviously not real)
 *
 * Past midnight dates are intentionally NOT flagged — a legitimate
 * "exhibition opened in 2025" date looks identical to a stale placeholder,
 * and the natgallery prose-lift path (`applyWhenProse`) already handles
 * past-midnight starts cleanly.
 *
 * Generalises `lib/handlers/heritage-fest-date.ts:looksLikeHeritagePlaceholder`
 * with the additional midnight + far-future heuristic.
 */
export function looksLikePlaceholderInstant(iso: string | null | undefined): boolean {
  if (!iso || typeof iso !== "string") return true;
  const trimmed = iso.trim();
  if (!trimmed) return true;

  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return true;

  const year = Number.parseInt(m[1], 10);
  if (year <= 1) return true;
  if (year >= 2099) return true;

  const hh = m[4];
  const mm = m[5];
  if (hh === "00" && mm === "00") {
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts) && ts - Date.now() >= 365 * 86_400_000) {
      return true;
    }
  }

  return false;
}

/** Narrow an unknown `@type` value to a supported event subtype string. */
function pickSupportedType(t: unknown): SupportedEventType | null {
  if (typeof t === "string") {
    return SUPPORTED_TYPES.has(t as SupportedEventType) ? (t as SupportedEventType) : null;
  }
  if (Array.isArray(t)) {
    for (const candidate of t) {
      if (typeof candidate === "string" && SUPPORTED_TYPES.has(candidate as SupportedEventType)) {
        return candidate as SupportedEventType;
      }
    }
  }
  return null;
}

/** Normalise an `offers` field that may be Offer, Offer[], or AggregateOffer.
 *  Returns null when none of the recognised numeric price fields appear. */
function parseOffers(raw: unknown): ParsedOffers | null {
  if (!raw || typeof raw !== "object") return null;
  const items: Record<string, unknown>[] = Array.isArray(raw)
    ? (raw as Record<string, unknown>[]).filter(
        (x): x is Record<string, unknown> => !!x && typeof x === "object",
      )
    : [raw as Record<string, unknown>];

  let price: number | undefined;
  let lowPrice: number | undefined;
  let highPrice: number | undefined;
  let priceCurrency: string | undefined;

  const num = (v: unknown): number | undefined => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string") {
      const n = Number.parseFloat(v);
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };

  for (const o of items) {
    if (typeof o.priceCurrency === "string" && !priceCurrency) {
      priceCurrency = o.priceCurrency;
    }
    const p = num(o.price);
    if (p !== undefined && price === undefined) price = p;
    const lp = num(o.lowPrice);
    if (lp !== undefined && lowPrice === undefined) lowPrice = lp;
    const hp = num(o.highPrice);
    if (hp !== undefined && highPrice === undefined) highPrice = hp;
  }

  if (
    price === undefined &&
    lowPrice === undefined &&
    highPrice === undefined &&
    priceCurrency === undefined
  ) {
    return null;
  }
  return { price, lowPrice, highPrice, priceCurrency };
}

/** Recursive parse — walks `@graph`, returns null when no Event found. */
function parseNode(node: unknown): ParsedEvent | null {
  if (!node || typeof node !== "object") return null;
  const obj = node as Record<string, unknown>;

  // Descend into @graph first; an embedding wrapper rarely IS the event.
  if (Array.isArray(obj["@graph"])) {
    for (const child of obj["@graph"] as unknown[]) {
      const found = parseNode(child);
      if (found) return found;
    }
  }

  const type = pickSupportedType(obj["@type"]);
  if (!type) return null;

  const name = typeof obj.name === "string" ? obj.name : null;
  const rawStart = typeof obj.startDate === "string" ? obj.startDate : null;
  const rawEnd = typeof obj.endDate === "string" ? obj.endDate : null;

  const placeholderFlags: PlaceholderFlags = {};
  let startDate: string | null = null;
  let endDate: string | null = null;
  if (rawStart) {
    if (looksLikePlaceholderInstant(rawStart)) {
      placeholderFlags.startYearFuture = true;
    } else {
      startDate = rawStart;
    }
  }
  if (rawEnd) {
    if (looksLikePlaceholderInstant(rawEnd)) {
      placeholderFlags.endYearFuture = true;
    } else {
      endDate = rawEnd;
    }
  }

  // Require SOME identifying signal — name or a usable startDate (or a
  // subEvent list, see below). An Event node with literally nothing on it
  // is not useful and almost certainly indicates a parsing miss upstream.
  const subEventRaw = obj.subEvent;
  let subEvent: ParsedEvent[] | null = null;
  if (Array.isArray(subEventRaw)) {
    const parsed = subEventRaw.map((s) => parseNode(s)).filter((p): p is ParsedEvent => p !== null);
    subEvent = parsed.length > 0 ? parsed : null;
  }

  if (!name && !startDate && !subEvent && !rawStart) {
    return null;
  }

  const offers = parseOffers(obj.offers);
  const isAccessibleForFreeRaw = obj.isAccessibleForFree;
  const isAccessibleForFree =
    typeof isAccessibleForFreeRaw === "boolean" ? isAccessibleForFreeRaw : null;

  return {
    type,
    name,
    startDate,
    endDate,
    offers,
    isAccessibleForFree,
    subEvent,
    placeholderFlags,
  };
}

/**
 * Parse an unknown JSON-LD payload into a sanitised `ParsedEvent`, or return
 * `null` when no supported Event node is present. Accepts:
 *   - a single Event-shaped object
 *   - a `@graph` wrapper
 *   - an EventSeries with subEvents
 *
 * Placeholder dates (`0001-01-01`, `>= 2099`, midnight + 365d+ horizon) are
 * detected and reflected in `placeholderFlags`; the corresponding fields are
 * set to `null` on the returned shape so callers can not accidentally
 * propagate them.
 */
export function safeParseEvent(raw: unknown): ParsedEvent | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") return null;

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const parsed = parseNode(item);
      if (parsed) return parsed;
    }
    return null;
  }

  return parseNode(raw);
}
