import { supabase } from "./supabase.js";
import { tagAffiliateUrl } from "./affiliate.js";
import type { EventInsert, OccurrenceInsert, ScraperEvent } from "@sg-today/types";

/** Strip transient scraper fields (prefixed with _) before DB upsert */
function toEventInsert(ev: EventInsert | ScraperEvent): EventInsert {
  if ("_pendingOccurrences" in ev) {
    const { _pendingOccurrences, ...dbFields } = ev as ScraperEvent;
    return dbFields;
  }
  return ev;
}

export async function upsertEvents(
  events: EventInsert[],
): Promise<{ created: number; updated: number }> {
  if (events.length === 0) return { created: 0, updated: 0 };

  const source = events[0].source;

  // Deduplicate by source_id — prevents PostgreSQL "ON CONFLICT DO UPDATE command
  // cannot affect a row a second time" when the API returns duplicates across pages
  const seen = new Set<string>();
  const dedupedEvents = events.filter((ev) => {
    if (seen.has(ev.source_id)) return false;
    seen.add(ev.source_id);
    return true;
  });

  const dedupedIds = dedupedEvents.map((e) => e.source_id);
  const { data: existing } = await supabase
    .from("events")
    .select("id, source_id, image_url")
    .eq("source", source)
    .in("source_id", dedupedIds);

  const existingMap = new Map(
    (existing ?? []).map((e) => [
      e.source_id as string,
      e as { id: string; image_url: string | null },
    ]),
  );

  // Preserve image_url from DB if the incoming event has null
  // Strip transient scraper fields and ensure is_recurring has a value before sending to Supabase
  const toUpsert = dedupedEvents.map((ev) => {
    const insert = toEventInsert(ev);
    const row = {
      ...insert,
      is_recurring: insert.is_recurring ?? false,
      source_url: tagAffiliateUrl(insert.source_url ?? null, source),
      ticket_url: tagAffiliateUrl(insert.ticket_url ?? null, source),
    };
    const stored = existingMap.get(ev.source_id);
    if (stored && !row.image_url && stored.image_url) {
      return { ...row, image_url: stored.image_url };
    }
    return row;
  });

  const { error } = await supabase
    .from("events")
    .upsert(toUpsert, { onConflict: "source,source_id" });

  if (error) throw new Error(`upsertEvents failed: ${error.message}`);

  const newIds = new Set(dedupedIds.filter((id) => !existingMap.has(id)));
  const created = newIds.size;
  const updated = dedupedIds.length - created;

  return { created, updated };
}

export async function upsertOccurrences(
  eventId: string,
  occurrences: OccurrenceInsert[],
): Promise<{ created: number }> {
  await supabase.from("event_occurrences").delete().eq("event_id", eventId);

  if (occurrences.length === 0) return { created: 0 };

  const rows = occurrences.map((o) => ({
    event_id: eventId,
    date: o.date,
    start_time: o.start_time ?? null,
    end_time: o.end_time ?? null,
  }));

  const { error } = await supabase.from("event_occurrences").insert(rows);
  if (error) throw error;

  return { created: rows.length };
}
