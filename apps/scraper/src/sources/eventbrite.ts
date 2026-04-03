import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const BASE_URL = "https://www.eventbriteapi.com/v3";

export async function scrapeEventbrite(): Promise<{ found: number; created: number; updated: number }> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const allEvents: EventInsert[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= 5) {
    const url = `${BASE_URL}/events/search/?location.address=Singapore&location.within=30km&start_date.keyword=today&expand=venue&page=${page}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${API_KEY}` } });
    if (!res.ok) throw new Error(`Eventbrite API error: ${res.status}`);

    const data = await res.json();
    for (const eb of data.events ?? []) {
      allEvents.push({
        title: eb.name?.text ?? "Untitled",
        description: eb.description?.text?.slice(0, 500) ?? null,
        start_time: eb.start?.utc,
        end_time: eb.end?.utc ?? null,
        category: categorizeEvent(eb.name?.text ?? "", eb.description?.text),
        is_free: eb.is_free ?? false,
        is_sold_out: eb.status === "completed",
        ticket_url: eb.url,
        image_url: eb.logo?.url ?? null,
        source: "eventbrite",
        source_id: String(eb.id),
        source_url: eb.url,
      });
    }
    hasMore = data.pagination?.has_more_items ?? false;
    page++;
  }

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
