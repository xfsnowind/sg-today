import {
  currencyCode,
  currencyPrefix,
  eventLastDay,
  isDateOnlyEnd,
  isSGTMidnight,
  paidBesideFree,
  sgtDayOf,
  type Event,
  type EventTimes,
  type SchedulePattern,
} from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl } from "@/lib/page-metadata";
import { timesAreOnRows } from "@/lib/schedule-pattern";
import { prettySourceName, sourceUrl } from "@/lib/source-utils";
import {
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";

/**
 * `endDate`: the last day alone when no end time is known, because a midnight
 * would end the event before that day (#182). A run of /concerts without a clock
 * ends on the day of its last performance (#506). One with a clock keeps the end
 * of its next night, or its nights would read as a single long event.
 */
function endDateOf(event: EventTimes & Pick<Event, "_upcoming_performances">): string | null {
  if (event.end_time) return isDateOnlyEnd(event) ? eventLastDay(event) : event.end_time;
  const last = event._upcoming_performances?.at(-1);
  return last && isSGTMidnight(event.start_time) ? sgtDayOf(new Date(last.start_time)) : null;
}

export function buildEventSchema(event: {
  title: string;
  description?: string | null;
  start_time: string;
  end_time: string | null;
  _occurrence_date?: string;
  _upcoming_performances?: Event["_upcoming_performances"];
  venue?: {
    name: string;
    address?: string | null;
    location?: unknown;
  } | null;
  image_url?: string | null;
  source_url: string | null;
  ticket_url?: string | null;
  source: string;
  category?: string[];
  is_free: boolean;
  is_sold_out?: boolean | null;
  /** True once a source actually REPORTED sold-out state (#60). */
  is_sold_out_known?: boolean | null;
  price_min?: number | null;
  price_max?: number | null;
  currency?: string | null;
  schedule_pattern?: SchedulePattern | null;
}) {
  const image = event.image_url && /^https?:\/\//i.test(event.image_url) ? event.image_url : null;
  const description = event.description?.slice(0, 300).trim() || null;
  const offerUrl = event.ticket_url ?? event.source_url ?? null;
  // Three states, not two. `availability` is OPTIONAL in schema.org, so
  // OMITTING it is the correct way to say "unknown" — whereas an unconditional
  // InStock is an active false claim to crawlers: 13 of 16 scrapers hardcode
  // `is_sold_out = false` without ever checking. Sources that DO read a real
  // upstream flag (eventbrite, luma, and now sistic) carry
  // `is_sold_out_known = true` and keep their answer.
  //
  // This mirrors the "empty → omit" treatment json-ld.tsx already gives
  // `dateModified`, and it matters beyond tidiness: the UI badge is honest
  // because it gates on `is_sold_out_known`, and leaving the markup
  // unconditional would reproduce the same lie one layer down.
  const availability = event.is_sold_out_known
    ? event.is_sold_out
      ? "https://schema.org/SoldOut"
      : "https://schema.org/InStock"
    : null;
  const priceCurrency = currencyCode(event.currency);
  const $ = currencyPrefix(event.currency);
  const priceRange =
    event.price_min != null && event.price_max != null && event.price_max > event.price_min
      ? `${$}${event.price_min}–${$}${event.price_max}`
      : null;

  const paidPrice = paidBesideFree(event);

  let offers: Record<string, unknown> | undefined;
  if (event.is_free) {
    offers = {
      "@type": "Offer",
      price: 0,
      priceCurrency,
      ...(availability ? { availability } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
    };
  } else if (paidPrice !== null) {
    // An `Offer` has one price, and 0 alone would call the event free.
    offers = {
      "@type": "AggregateOffer",
      lowPrice: 0,
      highPrice: paidPrice,
      priceCurrency,
      ...(availability ? { availability } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
    };
  } else if (event.price_min != null) {
    offers = {
      "@type": "Offer",
      price: event.price_min,
      priceCurrency,
      ...(availability ? { availability } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
      ...(priceRange ? { priceSpecification: { "@type": "PriceSpecification", priceRange } } : {}),
    };
  } else if (offerUrl) {
    offers = { "@type": "Offer", ...(availability ? { availability } : {}), url: offerUrl };
  }

  const streetAddress = event.venue?.address?.trim() || null;
  const geo = extractGeoCoordinates(event.venue?.location);
  const performer = buildPerformer(event);

  // I4 — when a structured schedule_pattern is set, emit `eventSchedule`
  // and OMIT the `startDate` / `endDate` properties on the parent Event
  // per schema.org canonical recurring-event modeling (F1.2 / F3.1). The
  // Schedule object's `repeatFrequency` / `byDay` / `startTime` / `endTime`
  // / `scheduleTimezone` give crawlers exact cadence info; concrete dates
  // come from each occurrence row separately. When the pattern is null we
  // keep the long-standing startDate/endDate fields untouched so existing
  // SEO + dateModified + Google's rich-result expectations are unaffected.
  // The same when the pattern has days and no time: only the row has it.
  const sp = timesAreOnRows(event.schedule_pattern) ? null : (event.schedule_pattern ?? null);
  const eventSchedule = sp
    ? {
        "@type": "Schedule" as const,
        repeatFrequency: sp.repeatFrequency,
        ...(sp.byDay && sp.byDay.length > 0 ? { byDay: sp.byDay } : {}),
        ...(sp.startTime ? { startTime: sp.startTime } : {}),
        ...(sp.endTime ? { endTime: sp.endTime } : {}),
        ...(sp.scheduleTimezone
          ? { scheduleTimezone: sp.scheduleTimezone }
          : { scheduleTimezone: "Asia/Singapore" }),
      }
    : null;
  const endDate = endDateOf(event);

  // Build the date / schedule portion conditionally — keep startDate /
  // endDate as plain optional fields on the union so existing tests can
  // still assert `.endDate` shape (TS treats union-only properties as
  // unsafe to access otherwise).
  const dateFields: {
    startDate?: string;
    endDate?: string;
    eventSchedule?: typeof eventSchedule;
  } = sp
    ? { eventSchedule }
    : {
        startDate: event.start_time,
        ...(endDate ? { endDate } : {}),
      };

  return {
    // MusicEvent is a schema.org SUBTYPE of Event, so this is strictly more
    // specific markup rather than a different contract — and it is what makes
    // a concert eligible for music-specific rich results.
    //
    // Keyed off `performer` rather than re-testing `category` so the two can
    // never drift: a PerformingGroup performer on a plain Event is exactly the
    // inconsistency a second switch would eventually produce.
    "@type": performer ? "MusicEvent" : "Event",
    name: event.title,
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
    ...dateFields,
    location: {
      "@type": "Place",
      name: event.venue?.name ?? "Singapore",
      address: {
        "@type": "PostalAddress",
        ...(streetAddress ? { streetAddress } : {}),
        addressLocality: "Singapore",
        addressCountry: "SG",
      },
      ...(geo ? { geo } : {}),
    },
    ...(event.source_url ? { url: event.source_url } : {}),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    organizer: {
      "@type": "Organization",
      name: prettySourceName(event.source),
      ...(sourceUrl(event.source) ? { url: sourceUrl(event.source)! } : {}),
    },
    ...(performer ? { performer } : {}),
    ...(event.is_free ? { isAccessibleForFree: true } : {}),
    ...(offers ? { offers } : {}),
  };
}

// Best-effort extraction of GeoCoordinates from whatever shape supabase returns
// for a PostGIS point. We accept either a parsed GeoJSON Point or an object
// with explicit lat/lng fields. Anything else (WKB hex, empty) → null, so we
// silently omit `geo` rather than emit garbage.
function extractGeoCoordinates(
  loc: unknown,
): { "@type": "GeoCoordinates"; latitude: number; longitude: number } | null {
  if (!loc || typeof loc !== "object") return null;
  const obj = loc as Record<string, unknown>;
  // GeoJSON Point: { type: "Point", coordinates: [lng, lat] }
  if (obj.type === "Point" && Array.isArray(obj.coordinates) && obj.coordinates.length >= 2) {
    const [lng, lat] = obj.coordinates;
    if (typeof lat === "number" && typeof lng === "number") {
      return { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
    }
  }
  // Plain { lat, lng } / { latitude, longitude } shape
  const lat =
    typeof obj.lat === "number" ? obj.lat : typeof obj.latitude === "number" ? obj.latitude : null;
  const lng =
    typeof obj.lng === "number"
      ? obj.lng
      : typeof obj.longitude === "number"
        ? obj.longitude
        : null;
  if (lat !== null && lng !== null) {
    return { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
  }
  return null;
}

// Music events get a PerformingGroup performer falling back to the event title
// (the act name often IS the title for SISTIC/Eventbrite gigs). Non-music
// events return null — emitting a generic Person/Organization without a real
// name is worse than omitting the property.
function buildPerformer(event: {
  title: string;
  category?: string[];
}): { "@type": string; name: string } | null {
  if (!event.category?.includes("music")) return null;
  const name = event.title.trim();
  if (!name) return null;
  return { "@type": "PerformingGroup", name };
}

export function escapeJsonLd(json: string): string {
  return json.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

/**
 * Home → date (→ category) trail for an /events cell. English by default;
 * the /zh cells pass their locale and translated labels so the trail names
 * Chinese pages and links the /zh URLs (until 2026-12-02 every /zh cell
 * emitted the English trail).
 */
export function buildBreadcrumbSchema(
  date: string,
  category?: string,
  localized?: { locale: Locale; home: string; dateLabel: string; categoryLabel?: string },
) {
  const locale = localized?.locale ?? "en";
  const items: { name: string; url: string }[] = [
    { name: localized?.home ?? "Home", url: absoluteUrl("/", locale) },
    {
      name: localized?.dateLabel ?? DATE_LABELS[date as DateParam] ?? date,
      url: absoluteUrl(`/events/${date}`, locale),
    },
  ];

  if (category) {
    items.push({
      name: localized?.categoryLabel ?? CATEGORY_LABELS[category as CategoryParam] ?? category,
      url: absoluteUrl(`/events/${date}/${category}`, locale),
    });
  }

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
