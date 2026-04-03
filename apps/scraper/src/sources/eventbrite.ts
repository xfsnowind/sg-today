import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const SEARCH_URL = "https://www.eventbriteapi.com/v3/destination/search/";

function toISOTimestamp(date: string, time: string): string {
  // date is "YYYY-MM-DD", time is "HH:MM" (local Singapore time)
  // Treat as Singapore time (UTC+8) and convert to ISO UTC string
  const localISO = `${date}T${time}:00+08:00`;
  return new Date(localISO).toISOString();
}

export async function scrapeEventbrite(): Promise<{ found: number; created: number; updated: number }> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const allEvents: EventInsert[] = [];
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
      const startTime = toISOTimestamp(
        eb.start_date ?? "",
        eb.start_time ?? "00:00",
      );
      const endTime =
        eb.end_date
          ? toISOTimestamp(eb.end_date, eb.end_time ?? "00:00")
          : null;

      allEvents.push({
        title: eb.name ?? "Untitled",
        description: eb.summary?.slice(0, 500) ?? null,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(eb.name ?? "", eb.summary ?? ""),
        is_free: eb.is_free ?? false,
        is_sold_out: eb.ticket_availability?.is_sold_out ?? false,
        ticket_url: eb.url ?? null,
        image_url: eb.image?.url ?? null,
        source: "eventbrite",
        source_id: String(eb.id),
        source_url: eb.url ?? null,
      });
    }

    continuation = pagination.continuation ?? null;
    page++;

    if (!continuation || results.length === 0) break;
  }

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
