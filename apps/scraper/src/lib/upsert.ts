import { supabase } from "./supabase.js";
import type { EventInsert } from "@sg-today/types";

export async function upsertEvents(
  events: EventInsert[],
): Promise<{ created: number; updated: number }> {
  if (events.length === 0) return { created: 0, updated: 0 };

  const source = events[0].source;

  // Fetch existing records in one query to preserve image_url
  const sourceIds = events.map((e) => e.source_id);
  const { data: existing } = await supabase
    .from("events")
    .select("id, source_id, image_url")
    .eq("source", source)
    .in("source_id", sourceIds);

  const existingMap = new Map(
    (existing ?? []).map((e) => [
      e.source_id as string,
      e as { id: string; image_url: string | null },
    ]),
  );

  // Preserve image_url from DB if the incoming event has null
  const toUpsert = events.map((ev) => {
    const stored = existingMap.get(ev.source_id);
    if (stored && !ev.image_url && stored.image_url) {
      return { ...ev, image_url: stored.image_url };
    }
    return ev;
  });

  const { error } = await supabase
    .from("events")
    .upsert(toUpsert, { onConflict: "source,source_id" });

  if (error) throw new Error(`upsertEvents failed: ${error.message}`);

  const newIds = new Set(sourceIds.filter((id) => !existingMap.has(id)));
  const created = newIds.size;
  const updated = events.length - created;

  return { created, updated };
}
