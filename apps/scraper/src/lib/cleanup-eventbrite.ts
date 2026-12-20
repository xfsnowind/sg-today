/**
 * Eventbrite past-event purge.
 *
 * Per Eventbrite API Terms of Use §3.1:
 *   "you may store Site Content relating to future events, but you may not
 *    store any Site Content relating to events that have occurred in the past"
 *
 * Runs after each Eventbrite scrape and deletes any source=eventbrite row whose
 * end_time has passed; the cascade FK clears dependent event_occurrences rows.
 */

import { supabase } from "./supabase.js";
import { politeFetch } from "./fetch.js";
import { type FetchFailure, recordFetchFailure } from "./fetch-failure-stats.js";

const PRUNE_CONCURRENCY = 5;
const PRUNE_LIMIT = 500;
const PRUNE_FETCH_TIMEOUT_MS = 8_000;

/**
 * Past this share of the pages requested, the sweep's failures read as a block
 * and escalate the digest. A block fails nearly every request once it starts (a
 * CloudFront wall, a rate limit that kicks in mid-sweep), while network weather
 * on a CI runner fails a handful of 500 (well under 1%). 10% sits far from
 * both, so neither a bad day nor a real block lands on the wrong side.
 */
const BLOCK_SHARE = 0.1;

/**
 * A cleanup step whose database call failed (#116). Both steps used to log the
 * error and return a count of 0, so a ToS purge the database refused read the
 * same as one with nothing to delete, and the digest never heard of either.
 * `count` is the writes that failed (cancel), else 1; `error` is the first one.
 */
export interface EventbriteCleanupFailure {
  step: "purge" | "sweep-read" | "cancel";
  error: string;
  count: number;
}

/** One run's purge and 404 sweep, as the digest reports them: null = that step's DB call failed. */
export interface EventbriteCleanup {
  deleted: number | null;
  checked: number | null;
  cancelled: number;
  failures: EventbriteCleanupFailure[];
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * HEAD-check active Eventbrite events with a future end_time and mark 404s as
 * `status='cancelled'`. The web layer filters by `status='active'`
 * (packages/supabase-client/src/events.ts), so the rows leave the UI while
 * staying in the DB for audit.
 *
 * Needed because Eventbrite's search API returns only ~150 results per scrape
 * while our DB accumulates more, and organizers can delete or unlist events
 * between runs — the next scrape never sees the deletion, so the row lingers
 * with a future end_time and its link 404s for users.
 *
 * Only an explicit 404 counts as authoritative deletion. Any other non-2xx
 * (403, 429, 5xx) or a network failure leaves the row alone but is recorded
 * via `recordFetchFailure`, so a block on our egress IP reaches the digest
 * instead of reading as "every event still exists". A few failures among the
 * pages are recorded `scattered`, which the digest watches without escalating;
 * any 403 or more than `BLOCK_SHARE` of the pages is a block and escalates.
 *
 * `checked` is null when the read failed: no row was checked, which a 0 would
 * pass off as an empty table.
 */
export async function pruneCancelledEventbriteEvents(): Promise<{
  checked: number | null;
  cancelled: number;
  failures: EventbriteCleanupFailure[];
}> {
  const nowIso = new Date().toISOString();
  const { data: events, error } = await supabase
    .from("events")
    .select("id, source_url")
    .eq("source", "eventbrite")
    .eq("status", "active")
    .or(`end_time.is.null,end_time.gte.${nowIso}`)
    .limit(PRUNE_LIMIT);

  if (error) {
    console.error("[eventbrite-cleanup] 404 sweep read failed:", error.message);
    return {
      checked: null,
      cancelled: 0,
      failures: [{ step: "sweep-read", error: error.message, count: 1 }],
    };
  }
  if (!events || events.length === 0) return { checked: 0, cancelled: 0, failures: [] };

  let cancelled = 0;
  let cancelFailure: EventbriteCleanupFailure | null = null;
  let requested = 0;
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (let i = 0; i < events.length; i += PRUNE_CONCURRENCY) {
    const batch = events.slice(i, i + PRUNE_CONCURRENCY);
    await Promise.all(
      batch.map(async (e) => {
        if (!e.source_url) return;
        // Strip our affiliate / utm querystring before checking — eventbrite
        // 404s on unknown ?aff= when the underlying event is also missing,
        // and we want to verify the canonical URL only.
        const cleanUrl = e.source_url.split("?")[0] ?? e.source_url;
        requested++;
        let status: number;
        try {
          const res = await politeFetch(cleanUrl, {
            method: "HEAD",
            redirect: "follow",
            signal: AbortSignal.timeout(PRUNE_FETCH_TIMEOUT_MS),
          });
          status = res.status;
        } catch (err) {
          failed.push({ source: "eventbrite", url: cleanUrl, error: errorText(err) });
          return;
        }
        if (status === 404) {
          const writeError = await markCancelled(e.id);
          if (writeError === null) cancelled++;
          else if (cancelFailure) cancelFailure.count++;
          else cancelFailure = { step: "cancel", error: writeError, count: 1 };
        } else if (status < 200 || status > 299) {
          failed.push({ source: "eventbrite", url: cleanUrl, status });
        }
      }),
    );
  }
  const blocked = failed.some((f) => f.status === 403) || failed.length > requested * BLOCK_SHARE;
  for (const f of failed) {
    recordFetchFailure(blocked ? f : { ...f, scattered: { checked: requested } });
  }
  return { checked: events.length, cancelled, failures: cancelFailure ? [cancelFailure] : [] };
}

/**
 * Soft-cancel one row: the error, or null when it was written. A failed write
 * is the database's failure, not Eventbrite's, so it is returned for the
 * sweep's `cancel` failure and never recorded as a fetch failure.
 */
async function markCancelled(id: string): Promise<string | null> {
  let message: string;
  try {
    const { error } = await supabase.from("events").update({ status: "cancelled" }).eq("id", id);
    if (!error) return null;
    message = error.message;
  } catch (err) {
    message = errorText(err);
  }
  console.error(`[eventbrite-cleanup] Cancel write failed for ${id}:`, message);
  return message;
}

/** `deleted` is null when the delete failed, so a refused purge never reads as "nothing ended". */
export async function purgePastEventbriteEvents(): Promise<{
  deleted: number | null;
  failures: EventbriteCleanupFailure[];
}> {
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from("events")
    .delete({ count: "exact" })
    .eq("source", "eventbrite")
    .lt("end_time", nowIso)
    .select("id");

  if (error) {
    console.error("[eventbrite-cleanup] Error:", error.message);
    return { deleted: null, failures: [{ step: "purge", error: error.message, count: 1 }] };
  }

  const deleted = data?.length ?? 0;
  console.log(`[eventbrite-cleanup] Deleted ${deleted} past Eventbrite events (per API ToS §3.1)`);
  return { deleted, failures: [] };
}
