import type { ScraperEvent } from "@sg-today/types";
import { supabase } from "./supabase.js";
import { upsertOccurrences } from "./upsert.js";

/**
 * Persist each event's `_pendingOccurrences`, ISOLATED per event so one failing
 * `upsertOccurrences` (which throws when both the atomic RPC and the fallback
 * INSERT fail) cannot abort the occurrences of every LATER event in the batch.
 *
 * occurrences are the ONLY way a recurring event renders on the site (getEvents
 * shows recurring events via event_occurrences), so a mid-loop throw silently
 * drops the rest of the batch's recurring events until the next successful run
 * (up to ~24h for the slow group). The round-1 fault-tolerance fix only reached
 * sistic + gbtb; seven other sources (meetup, sports-hub, heritage, luma,
 * esplanade, eventbrite, national-gallery) still ran a bare
 * `await upsertOccurrences(...)`. This shared helper gives them all one
 * fault-tolerant loop so the fix can't be forgotten again (round-3 H5).
 *
 * All sources use the same shared `supabase` singleton, so it is imported here
 * rather than threaded through every call site.
 */
export async function persistPendingOccurrences(
  source: string,
  events: readonly ScraperEvent[],
): Promise<void> {
  for (const ev of events) {
    const pending = ev._pendingOccurrences;
    if (!pending?.length || !ev.source_id) continue;
    try {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", source)
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) await upsertOccurrences(data.id, pending);
    } catch (err) {
      console.warn(
        `[${source}] persist occurrences failed for ${ev.source_id} (continuing): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
