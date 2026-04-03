import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

// Public REST endpoint — no auth required
const MEETUP_REST_URL =
  "https://api.meetup.com/find/upcoming_events?lon=103.8198&lat=1.3521&radius=30&page=50&fields=featured_photo";

// Fallback: scrape __NEXT_DATA__ from the public city events page
const MEETUP_CITY_PAGE = "https://www.meetup.com/cities/sg/singapore/events/";

async function fetchViaRestApi(): Promise<any[]> {
  const res = await fetch(MEETUP_REST_URL, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Meetup REST API error: ${res.status}`);
  const data = await res.json();
  // Response is { events: [...], meta: {...} }
  return data.events ?? [];
}

async function fetchViaPageScrape(): Promise<any[]> {
  const res = await fetch(MEETUP_CITY_PAGE, {
    headers: {
      Accept: "text/html",
      "User-Agent":
        "Mozilla/5.0 (compatible; sg-today-scraper/1.0; +https://sg.today)",
    },
  });
  if (!res.ok) throw new Error(`Meetup page fetch error: ${res.status}`);

  const html = await res.text();
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error("Meetup: __NEXT_DATA__ not found in page HTML");

  const nextData = JSON.parse(match[1]);
  // Attempt to locate an events array anywhere in the page props
  const pageProps = nextData?.props?.pageProps ?? {};
  const events: any[] =
    pageProps.events ??
    pageProps.initialEvents ??
    pageProps.upcomingEvents ??
    [];
  return events;
}

function normalizeRestEvent(e: any): EventInsert {
  const isFree = e.fee == null || e.fee.amount === 0;
  return {
    title: e.name ?? "Untitled",
    description: e.description?.slice(0, 500) ?? null,
    start_time: e.time
      ? new Date(e.time).toISOString()
      : new Date().toISOString(),
    end_time: e.duration
      ? new Date((e.time ?? Date.now()) + e.duration).toISOString()
      : null,
    category: categorizeEvent(e.name ?? "", e.description ?? ""),
    price_min: e.fee?.amount ?? null,
    price_max: e.fee?.amount ?? null,
    currency: e.fee?.currency ?? "SGD",
    is_free: isFree,
    is_sold_out: e.yes_rsvp_count != null && e.rsvp_limit != null
      ? e.yes_rsvp_count >= e.rsvp_limit
      : false,
    ticket_url: e.link ?? null,
    image_url: e.featured_photo?.photo_link ?? null,
    source: "meetup",
    source_id: String(e.id),
    source_url: e.link ?? null,
  };
}

function normalizePageEvent(e: any): EventInsert {
  const isFree = !e.feeSettings || e.feeSettings.amount === 0;
  return {
    title: e.title ?? e.name ?? "Untitled",
    description: e.description?.slice(0, 500) ?? null,
    start_time: e.dateTime ?? e.startTime ?? new Date().toISOString(),
    end_time: e.endTime ?? null,
    category: categorizeEvent(e.title ?? e.name ?? "", e.description ?? ""),
    price_min: e.feeSettings?.amount ?? null,
    price_max: e.feeSettings?.amount ?? null,
    currency: e.feeSettings?.currency ?? "SGD",
    is_free: isFree,
    is_sold_out: false,
    ticket_url: e.eventUrl ?? e.link ?? null,
    image_url: e.imageUrl ?? null,
    source: "meetup",
    source_id: String(e.id),
    source_url: e.eventUrl ?? e.link ?? null,
  };
}

export async function scrapeMeetup(): Promise<{ found: number; created: number; updated: number }> {
  let rawEvents: any[];
  let normalize: (e: any) => EventInsert;

  try {
    rawEvents = await fetchViaRestApi();
    normalize = normalizeRestEvent;
  } catch (restErr) {
    console.warn(`Meetup REST API failed (${(restErr as Error).message}), falling back to page scrape`);
    rawEvents = await fetchViaPageScrape();
    normalize = normalizePageEvent;
  }

  const allEvents: EventInsert[] = rawEvents.map(normalize);

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
