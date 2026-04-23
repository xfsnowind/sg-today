import type { Event } from "@sg-today/types";
import type { SelectedEvent, ThemeConfig } from "./types.js";

const WELL_KNOWN_VENUES = new Set([
  "esplanade",
  "gardens by the bay",
  "national gallery",
  "artscience museum",
  "singapore zoo",
  "mandai",
  "sentosa",
  "national museum",
  "sports hub",
  "victoria theatre",
  "sands expo",
  "marina bay sands",
]);

export function scoreEvent(event: Event): number {
  let score = 0;
  if (event.image_url) score += 3;
  if (event.is_free) score += 2;
  if (event.venue?.name) {
    const lower = event.venue.name.toLowerCase();
    for (const v of WELL_KNOWN_VENUES) {
      if (lower.includes(v)) {
        score += 1;
        break;
      }
    }
  }
  return score;
}

export function selectEvents(events: Event[], maxEvents: number): Event[] {
  const active = events.filter((e) => !e.is_sold_out && e.status === "active");
  const scored = active.map((e) => ({ event: e, score: scoreEvent(e) }));
  scored.sort((a, b) => b.score - a.score);

  const selected: Event[] = [];
  const categoryCounts = new Map<string, number>();

  for (const { event } of scored) {
    if (selected.length >= maxEvents) break;
    const cat = event.category[0] ?? "others";
    const count = categoryCounts.get(cat) ?? 0;
    if (count >= 2) continue;
    categoryCounts.set(cat, count + 1);
    selected.push(event);
  }

  // If category diversity limited us, fill remaining slots ignoring diversity
  if (selected.length < maxEvents) {
    const selectedIds = new Set(selected.map((e) => e.id));
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (!selectedIds.has(event.id)) {
        selected.push(event);
      }
    }
  }

  return selected;
}

export function formatEventTime(isoTime: string): string {
  const d = new Date(isoTime);
  const day = d.toLocaleDateString("en-SG", { weekday: "short", timeZone: "Asia/Singapore" });
  const time = d.toLocaleTimeString("en-SG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  });
  return `${day}, ${time}`;
}

export function formatEventPrice(
  isFree: boolean,
  priceMin: number | null,
  priceMax: number | null,
): string {
  if (isFree || (priceMin == null && priceMax == null)) return "Free";
  if (priceMin != null && priceMax != null && priceMin !== priceMax) {
    return `$${priceMin}–$${priceMax}`;
  }
  if (priceMin != null) return `$${priceMin}`;
  return "Free";
}

export function toSelectedEvent(event: Event): SelectedEvent {
  return {
    title: event.title,
    venue: event.venue?.name ?? "Singapore",
    time: formatEventTime(event.start_time),
    price: formatEventPrice(event.is_free, event.price_min, event.price_max),
    category: event.category,
    source_url: event.source_url ?? "",
    image_url: event.image_url,
    is_free: event.is_free,
  };
}

export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
): Promise<{ events: Event[]; dateRange: string }> {
  // Lazy import to avoid top-level Supabase init (env vars needed at runtime, not test time)
  const { supabase } = await import("../lib/supabase.js");
  const { getEvents } = await import("@sg-today/supabase-client");
  const { data } = await getEvents(supabase, {
    date: theme.dateFilter,
    category: theme.categoryFilter === "all" ? undefined : theme.categoryFilter,
    limit: 200,
  });

  const selected = selectEvents(data, maxEvents);

  // Compute date range string from the events
  let dateRange = "";
  if (selected.length > 0) {
    const dates = selected.map((e) =>
      new Date(e.start_time).toLocaleDateString("en-SG", {
        day: "numeric",
        month: "short",
        timeZone: "Asia/Singapore",
      }),
    );
    const unique = [...new Set(dates)];
    dateRange =
      unique.length <= 2 ? unique.join(" — ") : `${unique[0]} — ${unique[unique.length - 1]}`;
  }

  return { events: selected, dateRange };
}
