/**
 * Process-singleton buffer for category-fix events accumulated during a
 * scrape session.
 *
 * Why: with `runCategoryFix` (the post-scrape cron) being deleted in PR 6c,
 * we still want to preserve the cron's *batch=20-per-DeepSeek-call*
 * efficiency. Without batching, every suspicious event would fire its own
 * DeepSeek call → ~20× more API requests for category alone.
 *
 * Lifecycle (production):
 *   1. `upsertEvents` calls `enqueueSuspicious` whenever a new event's
 *      computed category looks suspicious (only "others", or
 *      sistic/sportshub-only "arts").
 *   2. When the buffer hits 20, an async flush is fire-and-forgotten so
 *      `enqueueSuspicious` itself never blocks the upsert path.
 *   3. At the end of a scrape session (`runFastScrapers` /
 *      `runSlowScrapers` after `Promise.allSettled`), the orchestrator
 *      calls `flushAll()` which drains any residual < 20 batch.
 *
 * Errors: a `processBatch` rejection is logged and the events are dropped
 * (the alternative — re-enqueue — risks an infinite retry loop if the
 * underlying issue is permanent). DeepSeek already retries on transient
 * 429/5xx via the throttle queue.
 */

import { processBatch, type SuspiciousCategoryEvent } from "./category-fix.js";

export type BufferedSuspiciousEvent = SuspiciousCategoryEvent;

const BATCH_SIZE = 20;

let buffer: BufferedSuspiciousEvent[] = [];
let inFlight: Promise<void> | null = null;

/**
 * Enqueue a suspicious event. Auto-triggers an async flush when the buffer
 * reaches `BATCH_SIZE` so callers don't pile up indefinitely.
 *
 * Non-blocking: even when auto-flush fires, this function returns
 * synchronously. Use `flushAll()` at end-of-session to await everything.
 */
export function enqueueSuspicious(event: BufferedSuspiciousEvent): void {
  buffer.push(event);
  if (buffer.length >= BATCH_SIZE) {
    void flush();
  }
}

/**
 * Drain the buffer entirely. Awaits any in-flight flush, then sends any
 * residual events as one final batch (size < BATCH_SIZE), repeating until
 * the buffer is empty AND no in-flight promise remains.
 */
export async function flushAll(): Promise<void> {
  while (buffer.length > 0 || inFlight) {
    if (inFlight) {
      await inFlight;
    }
    if (buffer.length > 0) {
      await flush();
    }
  }
}

/**
 * Flush up to `BATCH_SIZE` events from the buffer. If a flush is already
 * in flight, returns the existing promise (we don't kick off concurrent
 * batches because `processBatch` itself is sequential per call). Errors
 * are logged and swallowed so one bad batch doesn't kill subsequent ones.
 */
function flush(): Promise<void> {
  if (inFlight) return inFlight;
  if (buffer.length === 0) return Promise.resolve();

  const batch = buffer.splice(0, BATCH_SIZE);
  inFlight = processBatch(batch)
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
