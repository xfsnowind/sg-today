/**
 * Process-singleton buffer for category-fix events accumulated during a scrape
 * session. It exists to preserve the deleted post-scrape cron's
 * *batch=20-per-DeepSeek-call* efficiency: unbatched, every suspicious event
 * would fire its own call → ~20× more API requests for category alone.
 *
 * Lifecycle: `upsertEvents` calls `enqueueSuspicious` for each suspicious
 * category (only "others", or sistic/sportshub-only "arts"); at 20 an async
 * flush is fire-and-forgotten so enqueueing never blocks the upsert path; the
 * orchestrator calls `flushAll()` at end-of-session to drain the residual < 20.
 *
 * Errors: a `processBatch` rejection is logged and its events dropped —
 * re-enqueueing risks an infinite retry loop on a permanent failure, and
 * DeepSeek already retries transient 429/5xx via the throttle queue.
 */

import {
  needsAnchorSuggestion,
  processBatch,
  type SuspiciousCategoryEvent,
} from "./category-fix.js";

export type BufferedSuspiciousEvent = SuspiciousCategoryEvent;

const BATCH_SIZE = 20;

/**
 * Events are partitioned by whether they need DeepSeek to propose a reusable
 * anchor, and each lane fills to `BATCH_SIZE` independently.
 *
 * Why two lanes rather than one buffer plus a per-event flag: the anchor cost is
 * per-CALL, not per-event. Measured against the real API, asking for anchors on a
 * 20-event batch costs +40% total tokens and `completion_tokens_details` shows
 * ~95% of that is REASONING (BASE 3,238 reasoning tokens vs 7,264 with anchors);
 * the anchor strings themselves are only ~150 tokens. So a mixed batch pays the
 * full reasoning cost for all 20 events even if only one needs an anchor — and 0
 * of 30 production batches are homogeneous by luck. Asking inside one prompt for
 * a subset ("only these ids need an anchor") measured WORSE than asking for all
 * of them (+120%/+75% vs +53%/+88%): the exemption list is one more thing to
 * reason about, and it returned fewer anchors. Only a batch that never mentions
 * anchors avoids the cost, which requires the partition.
 *
 * 27.7% of the 581 suspicious production events have a mechanical anchor of <=3
 * words and so skip the anchor task entirely.
 */
type Lane = "short" | "long";
const LANES: Lane[] = ["short", "long"];

let buffers: Record<Lane, BufferedSuspiciousEvent[]> = { short: [], long: [] };
let inFlight: Promise<void> | null = null;

function laneFor(event: BufferedSuspiciousEvent): Lane {
  return needsAnchorSuggestion(event.title) ? "long" : "short";
}

/**
 * Enqueue a suspicious event into its lane, auto-flushing that lane at
 * `BATCH_SIZE`. Returns synchronously even when the flush fires; use
 * `flushAll()` at end-of-session to await everything.
 */
export function enqueueSuspicious(event: BufferedSuspiciousEvent): void {
  const lane = laneFor(event);
  buffers[lane].push(event);
  if (buffers[lane].length >= BATCH_SIZE) {
    void flush(lane);
  }
}

/**
 * Drain both lanes entirely — repeats until they are empty AND no in-flight
 * promise remains. A lane's residual < BATCH_SIZE is still sent, exactly as the
 * single-buffer version did.
 */
export async function flushAll(): Promise<void> {
  for (;;) {
    if (inFlight) {
      await inFlight;
      continue;
    }
    const pending = LANES.find((lane) => buffers[lane].length > 0);
    if (!pending) return;
    await flush(pending);
  }
}

/**
 * Flush up to `BATCH_SIZE` events from one lane. Returns the existing promise
 * when a flush is already in flight — no concurrent batches, because the
 * DeepSeek throttle serialises them anyway. Errors are logged and swallowed so
 * one bad batch doesn't kill the rest (including the other lane's events).
 */
function flush(lane: Lane): Promise<void> {
  if (inFlight) return inFlight;
  if (buffers[lane].length === 0) return Promise.resolve();

  const batch = buffers[lane].splice(0, BATCH_SIZE);
  inFlight = processBatch(batch, { learnAnchor: lane === "long" })
    .then(() => undefined)
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(
        `[category-buffer] ${lane}-lane flush failed (${batch.length} events dropped): ${msg}`,
      );
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

/** Test-only: reset the module-level state between test cases. */
export function _resetBuffer(): void {
  buffers = { short: [], long: [] };
  inFlight = null;
}
