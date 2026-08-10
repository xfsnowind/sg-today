/**
 * Schema.org Event JSON-LD safe parser with explicit placeholder detection.
 *
 * Why this exists: scrapers used to `as Record<string, unknown>` raw JSON-LD
 * and poke for keys. That cast hides shape drift and lets sentinel dates
 * (`0001-01-01`, `2099-01-01`, multi-year-future midnight ISO blobs) walk
 * straight into the DB — notably the NatGallery 2031-03-02 year-roll bug that
 * survived because the placeholder endDate passed the cast unchecked.
 *
 * Roadmap I2 (docs/audits/event/2026-06-21-improvement-roadmap.md): pairs
 * `schema-dts`'s compile-time discriminated unions with a runtime sanitisation
 * step — narrow `@type`, drill into `@graph` / EventSeries `subEvent[]`,
 * sanitise startDate / endDate via `looksLikePlaceholderInstant()`, and return
 * a uniform `ParsedEvent` with diagnostic `placeholderFlags`.
 *
 * Callers (national-gallery, sports-hub, stb) get `null` (not-an-event) or a
 * `ParsedEvent` with already-sanitised dates, so they no longer re-validate ISO
 * strings or guess at sentinels.
 *
 * schema-dts is TYPES-ONLY — imported so TypeScript flags shape regressions;
 * runtime parsing is pure narrowing.
 */
import type { Event, EventSeries, MusicEvent, SportsEvent, Festival } from "schema-dts";

/** Supported Event-shaped @type strings. `EventSeries` is parsed too so callers
 *  can decide how to handle its subEvents. */
export type SupportedEventType =
  | "Event"
  | "EventSeries"
  | "MusicEvent"
  | "SportsEvent"
  | "Festival";

/** Compile-time anchor over schema-dts's canonical union — keeps the imported
 *  types used and makes future widenings (e.g. ExhibitionEvent) show up here. */
export type AnyEvent = Event | EventSeries | MusicEvent | SportsEvent | Festival;

/** Each flag means `looksLikePlaceholderInstant` rejected that date field and
 *  it was nulled out in the returned shape. */
export interface PlaceholderFlags {
  startYearFuture?: true;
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
  /** `null` when the input carried a sentinel (0001-01-01, >= 2099, …) — see
   *  placeholderFlags. */
  startDate: string | null;
  /** `null` when sentinel — see placeholderFlags. */
  endDate: string | null;
  offers: ParsedOffers | null;
  isAccessibleForFree: boolean | null;
  /** Populated for `EventSeries` nodes; each subEvent is recursively parsed
   *  with its own placeholderFlags. */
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
 * True when an ISO date string is a placeholder/sentinel rather than a real date:
 *   - empty / unparseable input
 *   - year <= 1 (the `0001-01-01` HeritageFest sentinel)
 *   - year >= 2099 (NatGallery far-future placeholder)
 *   - SGT midnight (`T00:00:00`) AND >= 365 days in the FUTURE — the NatGallery
 *     2031-03-02 case, not yet 2099 but obviously not real
 *
 * Past midnight dates are intentionally NOT flagged: a legitimate "exhibition
 * opened in 2025" date is indistinguishable from a stale placeholder, and
 * natgallery's prose-lift path (`applyWhenProse`) already handles them.
 *
 * Generalises `handlers/heritage-fest-date.ts:looksLikeHeritagePlaceholder` with
 * the midnight + far-future heuristic.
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
 * Parse an unknown JSON-LD payload into a sanitised `ParsedEvent` (single
 * Event-shaped object, `@graph` wrapper, or EventSeries with subEvents), or
 * `null` when no supported Event node is present.
 *
 * Placeholder dates (`0001-01-01`, `>= 2099`, midnight + 365d+ horizon) are
 * reflected in `placeholderFlags` and nulled on the returned shape so callers
 * cannot accidentally propagate them.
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
