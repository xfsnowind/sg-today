/**
 * Bounded-parallelism `map` for the detail pages of a source and for the inline
 * DeepSeek autofix loops.
 *
 * Why: every autofix call site was a `for await` loop, so event N+1's DeepSeek
 * call did not start until event N's returned. With `DEEPSEEK_TIMEOUT_MS` at
 * 300000 and timeouts deliberately NOT retried (see `TIMEOUT_MAX_RETRIES`), nine
 * fully-timed-out calls in one group cost 45 minutes of wall clock with the log
 * completely silent — the 2026-08-09 Actions runs show exactly that. The calls
 * are independent per event, so the serialization bought nothing.
 *
 * Why bounded rather than `Promise.all`: `acquireThrottleSlot` in `deepseek.ts`
 * spaces request *starts* by `DEEPSEEK_MIN_INTERVAL_MS` but places no cap on
 * in-flight requests — it awaits a spacing turn, not the fetch. Unbounded
 * fan-out would therefore hold dozens of simultaneous 5-minute
 * AbortController/fetch pairs and re-create the 429 cascade the throttle exists
 * to prevent (the 2026-05-02 `--with-deepseek` audit stalled that way: every
 * batch hit 429 → 7s backoff → next batch repeats).
 *
 * Rejections are RETURNED, not thrown: a per-event autofix failure must never
 * cost the rest of the batch (the same reasoning as the per-event try/catch in
 * `upsert.ts`). Callers that don't care about failures can ignore the result.
 */

/** Default in-flight cap for DeepSeek-bearing loops. Matches sistic's existing
 * `DETAIL_CONCURRENCY = 5` so the two stages apply comparable pressure to the
 * upstream API. */
export const DEEPSEEK_CONCURRENCY = 5;

/**
 * Run `worker` over `items` with at most `limit` concurrent invocations.
 *
 * Results are returned in INPUT order. A task that throws contributes its
 * `Error` in place of a value instead of rejecting the whole batch, so one bad
 * event can't drop its siblings.
 *
 * `limit` is clamped to at least 1 — a misconfigured env var must degrade to
 * serial, never deadlock.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<Array<R | Error>> {
  if (items.length === 0) return [];

  const effectiveLimit = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  const results = new Array<R | Error>(items.length);

  // Shared cursor: each worker pulls the next index rather than being handed a
  // fixed slice, so one slow task can't idle a lane that still has work queued.
  let cursor = 0;
  async function lane(): Promise<void> {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (err) {
        results[index] = err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  await Promise.all(Array.from({ length: effectiveLimit }, () => lane()));
  return results;
}
