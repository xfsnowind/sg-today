import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const API_KEY = process.env.STB_TIH_API_KEY;

export async function scrapeSTB(): Promise<{ found: number; created: number; updated: number }> {
  if (!API_KEY) throw new Error("STB_TIH_API_KEY is required");

  const today = new Date().toISOString().split("T")[0];
  const allEvents: EventInsert[] = [];
  let offset = 0;
  const limit = 50;
  let hasMore = true;

  while (hasMore) {
    const url = `https://api.stb.gov.sg/content/events/v2/search?startDate=${today}&limit=${limit}&offset=${offset}`;
    const res = await fetch(url, { headers: { "X-API-Key": API_KEY, "Content-Type": "application/json" } });
    if (!res.ok) throw new Error(`STB API error: ${res.status}`);

    const data = await res.json();
    const events = data.data ?? [];

    for (const stb of events) {
      const startTime = stb.startDate ?? stb.eventDate;
      if (!startTime) continue;

      allEvents.push({
        title: stb.name,
        description: stb.description?.slice(0, 500) ?? null,
        start_time: new Date(startTime).toISOString(),
        end_time: stb.endDate ? new Date(stb.endDate).toISOString() : null,
        category: categorizeEvent(stb.name, stb.description),
        is_free: stb.pricing?.type === "free",
        ticket_url: stb.officialWebsite ?? null,
        image_url: stb.thumbnails?.[0]?.url ?? stb.imageUrl ?? null,
        source: "stb",
        source_id: stb.uuid ?? String(stb.id ?? `stb-${offset}`),
        source_url: stb.officialWebsite ?? null,
      });
    }
    hasMore = events.length === limit;
    offset += limit;
  }

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
