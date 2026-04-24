export const NO_TIME_SOURCES = new Set([
  "esplanade",
  "natgallery",
  "sportshub",
  "visitsg",
  "onepa",
]);

export function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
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
): string | null {
  const startDate = new Date(startStr);
  const now = new Date();

  if (isMidnightUtc(startStr)) {
    if (NO_TIME_SOURCES.has(source)) return null;
    if (source === "sistic") return null;
  }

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
  if (endStr && !isMidnightUtc(endStr)) {
    const endTime = timeFmt(endStr);
    if (endTime !== startTime) return `${datePrefix}${startTime} – ${endTime}`;
  }
  return `${datePrefix}${startTime}`;
}

export function isNew(createdAt: string): boolean {
  return Date.now() - new Date(createdAt).getTime() < 86400000;
}

export function buildEventSchema(event: {
  title: string;
  start_time: string;
  end_time: string | null;
  venue?: { name: string } | null;
  source_url: string | null;
  source: string;
  is_free: boolean;
}) {
  return {
    "@type": "Event",
    name: event.title,
    startDate: event.start_time,
    ...(event.end_time ? { endDate: event.end_time } : {}),
    location: {
      "@type": "Place",
      name: event.venue?.name ?? "Singapore",
      address: { "@type": "PostalAddress", addressCountry: "SG" },
    },
    ...(event.source_url ? { url: event.source_url } : {}),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    organizer: { "@type": "Organization", name: event.source },
    ...(event.is_free
      ? {
          isAccessibleForFree: true,
          offers: { "@type": "Offer", price: 0, priceCurrency: "SGD" },
        }
      : {}),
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
      item: {
        "@id": item.url,
        name: item.name,
      },
    })),
  };
}
