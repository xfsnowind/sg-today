import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import type { EventInsert } from "@sg-today/types";

const GRAPHQL_URL = "https://api.meetup.com/gql";
const QUERY = `query($lat: Float!, $lon: Float!, $first: Int!) {
  rankedEvents(filter: { lat: $lat, lon: $lon, radius: 30 }, first: $first) {
    edges {
      node {
        id title description dateTime endTime eventUrl imageUrl
        venue { name address }
        feeSettings { amount currency }
      }
    }
  }
}`;

export async function scrapeMeetup(): Promise<{ found: number; created: number; updated: number }> {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: QUERY,
      variables: { lat: 1.3521, lon: 103.8198, first: 100 },
    }),
  });
  if (!res.ok) throw new Error(`Meetup API error: ${res.status}`);

  const data = await res.json();
  const edges = data.data?.rankedEvents?.edges ?? [];

  const allEvents: EventInsert[] = edges.map((edge: any) => {
    const e = edge.node;
    const isFree = !e.feeSettings || e.feeSettings.amount === 0;
    return {
      title: e.title,
      description: e.description?.slice(0, 500) ?? null,
      start_time: e.dateTime,
      end_time: e.endTime ?? null,
      category: categorizeEvent(e.title, e.description),
      price_min: e.feeSettings?.amount ?? null,
      price_max: e.feeSettings?.amount ?? null,
      currency: e.feeSettings?.currency ?? "SGD",
      is_free: isFree,
      ticket_url: e.eventUrl,
      image_url: e.imageUrl ?? null,
      source: "meetup",
      source_id: String(e.id),
      source_url: e.eventUrl,
    };
  });

  const { created, updated } = await upsertEvents(allEvents);
  return { found: allEvents.length, created, updated };
}
