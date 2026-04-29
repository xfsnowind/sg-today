import { isSGTMidnight } from "@sg-today/types";
import { prettySourceName, sourceUrl } from "@/lib/source-utils";

export { isSGTMidnight };

export const NO_TIME_SOURCES = new Set([
  "esplanade",
  "natgallery",
  "sportshub",
  "visitsg",
  "onepa",
]);

const MULTI_DAY_THRESHOLD_MS = 2 * 86_400_000; // ≥ 2 days

/**
 * An event is "all-day / no specific time" — i.e. belongs in the Exhibitions
 * section, not in a time-of-day bucket like "Early Birds":
 *   - SGT midnight start from a NO_TIME_SOURCES (or sistic) source
 *     — the long-standing placeholder shape;
 *   - NO_TIME_SOURCES (or sistic) event with no end_time — covers shapes the
 *     scraper has nulled out (e.g. NatGallery's start===end at 08:00 SGT);
 *   - NO_TIME_SOURCES (or sistic) event spanning ≥ 2 days and not recurring
 *     — multi-day exhibitions whose CMS stamps a placeholder hour like 08:00
 *     because the real meaning is "open during museum hours". Recurring
 *     events are excluded because their occurrence rows carry real times.
 */
export function isAllDayEvent(e: {
  start_time: string;
  end_time: string | null | undefined;
  source: string;
  is_recurring?: boolean | null;
}): boolean {
  const noTimeSource = NO_TIME_SOURCES.has(e.source) || e.source === "sistic";
  if (!noTimeSource) return false;
  if (isSGTMidnight(e.start_time)) return true;
  if (!e.end_time) return true;
  if (!e.is_recurring) {
    const span = new Date(e.end_time).getTime() - new Date(e.start_time).getTime();
    if (Number.isFinite(span) && span >= MULTI_DAY_THRESHOLD_MS) return true;
  }
  return false;
}

export function getSingaporeHour(dateStr: string): number {
  return parseInt(
    new Date(dateStr).toLocaleString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Singapore",
    }),
    10,
  );
}

export function formatTime(
  startStr: string,
  endStr: string | null | undefined,
  source: string,
  dateFilter?: string,
  isRecurring?: boolean | null,
): string | null {
  const startDate = new Date(startStr);
  const now = new Date();

  // Suppress time display for events that are effectively all-day for their
  // source — covers SGT-midnight placeholders, null end_time, and multi-day
  // NO_TIME_SOURCES exhibitions whose start hour is a placeholder.
  if (
    isAllDayEvent({
      start_time: startStr,
      end_time: endStr ?? null,
      source,
      is_recurring: isRecurring ?? false,
    })
  ) {
    return null;
  }
  if (isSGTMidnight(startStr) && source === "sistic") return null;

  const timeFmt = (s: string) =>
    new Date(s).toLocaleTimeString("en-SG", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Singapore",
    });

  const dateFmt = (s: string) =>
    new Date(s).toLocaleDateString("en-SG", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "Asia/Singapore",
    });

  const isMultiDayFilter = dateFilter === "weekend" || dateFilter === "week";

  const eventDay = startDate.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });
  const todayDay = now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });

  const isLongRunning = startDate.getTime() < now.getTime() - 86400000;
  const showDate = isMultiDayFilter || (eventDay !== todayDay && !isLongRunning);
  const datePrefix = showDate ? `${dateFmt(startStr)} · ` : "";

  const startTime = timeFmt(startStr);
  if (endStr && !isSGTMidnight(endStr)) {
    const endTime = timeFmt(endStr);
    if (endTime !== startTime) return `${datePrefix}${startTime} – ${endTime}`;
  }
  return `${datePrefix}${startTime}`;
}

export function isNew(createdAt: string): boolean {
  return Date.now() - new Date(createdAt).getTime() < 86400000;
}

/**
 * True when the event's end_time falls on the same SGT calendar day as
 * `now` (default: real now) and is still in the future. Used to surface
 * an "Ends today" urgency pill on event cards so visitors don't miss
 * exhibitions/runs/workshops that wrap before midnight.
 */
export function endsTodaySGT(endTime: string | null | undefined, now: Date = new Date()): boolean {
  if (!endTime) return false;
  const end = new Date(endTime);
  if (!Number.isFinite(end.getTime())) return false;
  if (end.getTime() <= now.getTime()) return false;
  const endDay = end.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });
  const todayDay = now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });
  return endDay === todayDay;
}

export function buildEventSchema(event: {
  title: string;
  description?: string | null;
  start_time: string;
  end_time: string | null;
  venue?: { name: string } | null;
  image_url?: string | null;
  source_url: string | null;
  ticket_url?: string | null;
  source: string;
  is_free: boolean;
  is_sold_out?: boolean | null;
  price_min?: number | null;
  price_max?: number | null;
}) {
  const image = event.image_url && /^https?:\/\//i.test(event.image_url) ? event.image_url : null;
  const description = event.description?.slice(0, 300).trim() || null;
  const offerUrl = event.ticket_url ?? event.source_url ?? null;
  const availability = event.is_sold_out
    ? "https://schema.org/SoldOut"
    : "https://schema.org/InStock";
  const priceRange =
    event.price_min != null && event.price_max != null && event.price_max > event.price_min
      ? `$${event.price_min}–$${event.price_max}`
      : null;

  let offers: Record<string, unknown> | undefined;
  if (event.is_free) {
    offers = {
      "@type": "Offer",
      price: 0,
      priceCurrency: "SGD",
      availability,
      ...(offerUrl ? { url: offerUrl } : {}),
    };
  } else if (event.price_min != null) {
    offers = {
      "@type": "Offer",
      price: event.price_min,
      priceCurrency: "SGD",
      availability,
      ...(offerUrl ? { url: offerUrl } : {}),
      ...(priceRange ? { priceSpecification: { "@type": "PriceSpecification", priceRange } } : {}),
    };
  } else if (offerUrl) {
    offers = { "@type": "Offer", availability, url: offerUrl };
  }

  return {
    "@type": "Event",
    name: event.title,
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
    startDate: event.start_time,
    ...(event.end_time ? { endDate: event.end_time } : {}),
    location: {
      "@type": "Place",
      name: event.venue?.name ?? "Singapore",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Singapore",
        addressCountry: "SG",
      },
    },
    ...(event.source_url ? { url: event.source_url } : {}),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    organizer: {
      "@type": "Organization",
      name: prettySourceName(event.source),
      ...(sourceUrl(event.source) ? { url: sourceUrl(event.source)! } : {}),
    },
    ...(event.is_free ? { isAccessibleForFree: true } : {}),
    ...(offers ? { offers } : {}),
  };
}

export function escapeJsonLd(json: string): string {
  return json.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

import {
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";

const BASE_URL = "https://sgtoday.sg";

export function buildBreadcrumbSchema(date: string, category?: string) {
  const items: { name: string; url: string }[] = [
    { name: "Home", url: BASE_URL },
    { name: DATE_LABELS[date as DateParam] ?? date, url: `${BASE_URL}/events/${date}` },
  ];

  if (category) {
    items.push({
      name: CATEGORY_LABELS[category as CategoryParam] ?? category,
      url: `${BASE_URL}/events/${date}/${category}`,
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
