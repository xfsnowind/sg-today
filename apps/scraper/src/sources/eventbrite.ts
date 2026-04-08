import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const SEARCH_URL = "https://www.eventbriteapi.com/v3/destination/search/";

const MEDIA_URL = "https://www.eventbriteapi.com/v3/media";

async function fetchImageUrl(imageId: string | number): Promise<string | null> {
  try {
    const res = await fetch(`${MEDIA_URL}/${imageId}/?token=${API_KEY}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.url ?? data.image_sizes?.small ?? null;
  } catch {
    return null;
  }
}

function toISOTimestamp(date: string, time: string): string {
  // date is "YYYY-MM-DD", time is "HH:MM" (local Singapore time)
  // Treat as Singapore time (UTC+8) and convert to ISO UTC string
  const localISO = `${date}T${time}:00+08:00`;
  return new Date(localISO).toISOString();
}

export async function scrapeEventbrite(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const rawEvents: { eb: any; insert: EventInsert }[] = [];
  let continuation: string | null = null;
  let page = 0;
  const MAX_PAGES = 3;

  while (page < MAX_PAGES) {
    const body: Record<string, unknown> = {
      event_search: {
        dates: "current_future",
        page_size: 50,
        q: "Singapore",
        ...(continuation ? { continuation } : {}),
      },
    };

    const res = await fetch(`${SEARCH_URL}?token=${API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Eventbrite API error: ${res.status}`);

    const data = await res.json();
    const results: any[] = data.events?.results ?? [];
    const pagination = data.events?.pagination ?? {};

    for (const eb of results) {
      const startTime = toISOTimestamp(eb.start_date ?? "", eb.start_time ?? "00:00");
      const endTime = eb.end_date ? toISOTimestamp(eb.end_date, eb.end_time ?? "00:00") : null;

      // Extract price from ticket_availability or primary_venue_ticket
      const minPriceRaw = eb.ticket_availability?.minimum_ticket_price?.major_value;
      const maxPriceRaw = eb.ticket_availability?.maximum_ticket_price?.major_value;
      const priceMin = minPriceRaw != null ? parseFloat(minPriceRaw) || null : null;
      const priceMax = maxPriceRaw != null ? parseFloat(maxPriceRaw) || null : null;

      rawEvents.push({
        eb,
        insert: {
          title: eb.name ?? "Untitled",
          description: eb.summary?.slice(0, 500) ?? null,
          start_time: startTime,
          end_time: endTime,
          category: categorizeEvent(eb.name ?? "", eb.summary ?? "", eb.is_free),
          price_min: priceMin,
          price_max: priceMax,
          is_free: eb.is_free ?? false,
          is_sold_out: eb.ticket_availability?.is_sold_out ?? false,
          ticket_url: `https://www.eventbrite.sg/e/${eb.id}`,
          image_url: eb.image?.url ?? null,
          source: "eventbrite",
          source_id: String(eb.id),
          source_url: `https://www.eventbrite.sg/e/${eb.id}`,
          raw_date_text: `${eb.start_date ?? ""} ${eb.start_time ?? ""}`.trim() || null,
        },
      });
    }

    continuation = pagination.continuation ?? null;
    page++;

    if (!continuation || results.length === 0) break;
  }

  // Batch fetch images for events missing image_url but having image_id
  const needsImage = rawEvents.filter(({ eb, insert }) => !insert.image_url && eb.image_id);
  if (needsImage.length > 0) {
    console.log(`[eventbrite] Fetching ${needsImage.length} images...`);
    // Fetch in batches of 10 to avoid rate limits
    for (let i = 0; i < needsImage.length; i += 10) {
      const batch = needsImage.slice(i, i + 10);
      const results = await Promise.allSettled(batch.map(({ eb }) => fetchImageUrl(eb.image_id)));
      results.forEach((result, idx) => {
        if (result.status === "fulfilled" && result.value) {
          batch[idx].insert.image_url = result.value;
        }
      });
    }
  }

  const allEvents = rawEvents.map(({ insert }) => insert);

  // DeepSeek enrichment for multi-day events that might be recurring
  if (process.env.DEEPSEEK_API_KEY) {
    const multiDay = allEvents.filter((e) => {
      if (!e.end_time) return false;
      const startMs = new Date(e.start_time).getTime();
      const endMs = new Date(e.end_time).getTime();
      const daysDiff = (endMs - startMs) / (86400 * 1000);
      return daysDiff > 2; // More than 2 days span — likely recurring
    });

    if (multiDay.length > 0) {
      console.log(`[eventbrite] Checking ${multiDay.length} multi-day events with DeepSeek...`);
      const { callDeepSeek } = await import("../lib/deepseek.js");

      for (const event of multiDay.slice(0, 10)) {
        // Only check if title suggests recurring (contains month names, "weekly", etc.)
        const hint = `${event.title} ${event.description ?? ""}`.toLowerCase();
        if (
          !/every|weekly|tuesday|wednesday|thursday|friday|saturday|sunday|monthly/i.test(hint) &&
          !/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{4}\b/i.test(event.title)
        ) {
          continue;
        }

        try {
          const rawText = `${event.title}. Start: ${event.start_time}, End: ${event.end_time}. ${(event.description ?? "").slice(0, 200)}`;
          const ds = await callDeepSeek("eventbrite", rawText);
          if (ds && ds.confidence >= 80 && ds.extracted.start_date) {
            const newStart = ds.extracted.start_time
              ? `${ds.extracted.start_date}T${ds.extracted.start_time}:00+08:00`
              : event.start_time;
            event.start_time = newStart;
            event.review_status = "auto_resolved";
            event.deepseek_response = ds as unknown as Record<string, unknown>;
            console.log(`[eventbrite] DeepSeek: "${event.title.slice(0, 40)}" → ${newStart}`);
          }
        } catch {
          /* skip */
        }
      }
    }
  }

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
