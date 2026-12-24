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
  chunkCategoryBatches,
  processBatch,
  type SuspiciousCategoryEvent,
} from "./category-batch.js";

export type BufferedSuspiciousEvent = SuspiciousCategoryEvent;

const BATCH_SIZE = 20;

/**
 * One queue, flushed in batches of `BATCH_SIZE`. A batch asks DeepSeek for
 * reusable anchors when any of its events needs one (`chunkCategoryBatches`).
 *
 * Until 2026-11-14 events went into two lanes — "short" (mechanical anchor <= 3
 * words, prompt without the anchor task) and "long" — because with thinking ON
 * the anchor task cost ~95% extra reasoning per call (2026-08-11). The category
 * call has disabled thinking since 2026-09-06 (31 vs 19 output tokens/event with
 * and without anchors), so the lanes only doubled the calls; see
 * tests/lib/category-buffer-lanes.test.ts for the numbers.
 */
let buffer: BufferedSuspiciousEvent[] = [];
let inFlight: Promise<void> | null = null;

/**
 * Enqueue a suspicious event, auto-flushing at `BATCH_SIZE`. Returns
 * synchronously even when the flush fires; use `flushAll()` at end-of-session
 * to await everything.
 */
export function enqueueSuspicious(event: BufferedSuspiciousEvent): void {
  buffer.push(event);
  if (buffer.length >= BATCH_SIZE) {
    void flush();
  }
}

/**
 * Drain the queue entirely — repeats until it is empty AND no in-flight promise
 * remains. A residual < BATCH_SIZE is still sent.
 */
export async function flushAll(): Promise<void> {
  for (;;) {
    if (inFlight) {
      await inFlight;
      continue;
    }
    if (buffer.length === 0) return;
    await flush();
  }
}

/**
 * Flush up to `BATCH_SIZE` events. Returns the existing promise when a flush is
 * already in flight — no concurrent batches, because the DeepSeek throttle
 * serialises them anyway. Errors are logged and swallowed so one bad batch
 * doesn't kill the rest.
 */
function flush(): Promise<void> {
  if (inFlight) return inFlight;
  if (buffer.length === 0) return Promise.resolve();

  const [{ batch, learnAnchor }] = chunkCategoryBatches(buffer.splice(0, BATCH_SIZE), BATCH_SIZE);
  inFlight = processBatch(batch, { learnAnchor })
    .then(() => undefined)
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[category-buffer] flush failed (${batch.length} events dropped): ${msg}`);
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

/** Test-only: reset the module-level state between test cases. */
export function _resetBuffer(): void {
  buffer = [];
  inFlight = null;
}
