import { supabase } from "./supabase.js";
import type { EventInsert } from "@sg-today/types";

export async function upsertEvents(
  events: EventInsert[],
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;

  for (const event of events) {
    const { data: existing } = await supabase
      .from("events")
      .select("id")
      .eq("source", event.source)
      .eq("source_id", event.source_id)
      .single();

    if (existing) {
      await supabase.from("events").update(event).eq("id", existing.id);
      updated++;
    } else {
      await supabase.from("events").insert(event);
      created++;
    }
  }

  return { created, updated };
}
