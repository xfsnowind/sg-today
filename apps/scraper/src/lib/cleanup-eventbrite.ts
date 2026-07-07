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
import { politeFetch } from "./fetch.js";

const PRUNE_CONCURRENCY = 5;
const PRUNE_LIMIT = 500;
const PRUNE_FETCH_TIMEOUT_MS = 8_000;

/**
 * HEAD-check active Eventbrite events whose end_time is still in the future
 * and mark 404 responses as `status='cancelled'`. The web layer filters by
 * `status='active'` (see packages/supabase-client/src/events.ts) so the rows
 * disappear from the UI without being deleted (we keep the row for audit).
 *
 * Why this is needed: Eventbrite's search API returns ~150 results per scrape
 * but our DB accumulates more over time, and organizers can delete or unlist
 * events between runs. The next scrape simply doesn't see the deletion, so
 * the row lingers with a future end_time and the link 404s for users.
 *
 * Networking failures (timeout, DNS, etc.) are silently skipped — only an
 * explicit 404 is treated as authoritative deletion.
 */
export async function pruneCancelledEventbriteEvents(): Promise<{
  checked: number;
  cancelled: number;
}> {
  const nowIso = new Date().toISOString();
  const { data: events, error } = await supabase
    .from("events")
    .select("id, source_url")
    .eq("source", "eventbrite")
    .eq("status", "active")
    .or(`end_time.is.null,end_time.gte.${nowIso}`)
    .limit(PRUNE_LIMIT);

  if (error || !events || events.length === 0) {
    return { checked: 0, cancelled: 0 };
  }

  let cancelled = 0;
  for (let i = 0; i < events.length; i += PRUNE_CONCURRENCY) {
    const batch = events.slice(i, i + PRUNE_CONCURRENCY);
    await Promise.all(
      batch.map(async (e) => {
        if (!e.source_url) return;
        // Strip our affiliate / utm querystring before checking — eventbrite
        // 404s on unknown ?aff= when the underlying event is also missing,
        // and we want to verify the canonical URL only.
        const cleanUrl = e.source_url.split("?")[0] ?? e.source_url;
        try {
          const res = await politeFetch(cleanUrl, {
            method: "HEAD",
            redirect: "follow",
            signal: AbortSignal.timeout(PRUNE_FETCH_TIMEOUT_MS),
          });
          if (res.status === 404) {
            await supabase.from("events").update({ status: "cancelled" }).eq("id", e.id);
            cancelled++;
          }
        } catch {
          // network/timeout/DNS — leave row as-is; next run will retry
        }
      }),
    );
  }
  return { checked: events.length, cancelled };
}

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
