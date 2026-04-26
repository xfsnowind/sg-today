/**
 * Eventbrite past-event purge.
 *
 * Per Eventbrite API Terms of Use §3.1:
 *   "you may store Site Content relating to future events, but you may not
 *    store any Site Content relating to events that have occurred in the past"
 *
 * This task runs after each Eventbrite scrape and deletes any source=eventbrite
 * row whose end_time has passed. Cascade FK on event_occurrences also clears
 * dependent occurrence rows.
 */

import { supabase } from "./supabase.js";

export async function purgePastEventbriteEvents(): Promise<{ deleted: number }> {
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from("events")
    .delete({ count: "exact" })
    .eq("source", "eventbrite")
    .lt("end_time", nowIso)
    .select("id");

  if (error) {
    console.error("[eventbrite-cleanup] Error:", error.message);
    return { deleted: 0 };
  }

  const deleted = data?.length ?? 0;
  console.log(`[eventbrite-cleanup] Deleted ${deleted} past Eventbrite events (per API ToS §3.1)`);
  return { deleted };
}
