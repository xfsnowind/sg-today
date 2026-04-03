import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const MEETUP_CITY_PAGE = "https://www.meetup.com/cities/sg/singapore/";

const EVENT_ARRAYS = [
  "todayEvents",
  "eventsInLocation",
  "thisWeekendEvents",
  "topicalEventsMusic",
  "topicalEventsSocial",
  "topicalEventsOutdoor",
  "topicalEventsSports",
] as const;

async function fetchPageEvents(): Promise<any[]> {
  const res = await fetch(MEETUP_CITY_PAGE, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });

  if (!res.ok) throw new Error(`Meetup page fetch error: ${res.status}`);

  const html = await res.text();
  const match = html.match(
    /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/
  );
  if (!match) throw new Error("Meetup: __NEXT_DATA__ not found in page HTML");

  const nextData = JSON.parse(match[1]);
  const pageProps: Record<string, any> = nextData?.props?.pageProps ?? {};

  // Merge all event arrays and deduplicate by id
  const seen = new Set<string>();
  const merged: any[] = [];

  for (const key of EVENT_ARRAYS) {
    const arr: any[] = Array.isArray(pageProps[key]) ? pageProps[key] : [];
    for (const event of arr) {
      const id = String(event?.id ?? "");
      if (id && !seen.has(id)) {
        seen.add(id);
        merged.push(event);
      }
    }
  }

  return merged;
}

function buildImageUrl(photo: any): string | null {
  if (!photo) return null;
  const base: string = photo.baseUrl ?? "";
  const id: string = photo.id ?? "";
  if (!base || !id) return null;
  // Construct: baseUrl + id + /676x380.webp
  return `${base.replace(/\/$/, "")}/${id}/676x380.webp`;
}

function normalizeEvent(e: any): EventInsert {
  const isFree =
    e.feeSettings == null ||
    e.feeSettings.amount == null ||
    e.feeSettings.amount === 0;

  return {
    title: e.title ?? e.name ?? "Untitled",
    description: e.description ? String(e.description).slice(0, 500) : null,
    start_time: e.dateTime ?? e.startTime ?? new Date().toISOString(),
    end_time: e.endTime ?? null,
    category: categorizeEvent(e.title ?? e.name ?? "", e.description ?? ""),
    price_min: e.feeSettings?.amount ?? null,
    price_max: e.feeSettings?.amount ?? null,
    currency: e.feeSettings?.currency ?? "SGD",
    is_free: isFree,
    is_sold_out: false,
    ticket_url: e.eventUrl ?? null,
    image_url: buildImageUrl(e.featuredEventPhoto),
    source: "meetup",
    source_id: String(e.id),
    source_url: e.eventUrl ?? null,
  };
}

export async function scrapeMeetup(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const rawEvents = await fetchPageEvents();
  console.log(`[meetup] Found ${rawEvents.length} events from page scrape`);

  const allEvents: EventInsert[] = rawEvents.map(normalizeEvent);

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
