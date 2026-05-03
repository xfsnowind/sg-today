/**
 * Scrape-session dedup for DeepSeek calls.
 *
 * Why: parallel scrapers (sistic's `Promise.all` batches of 5, runFastScrapers
 * / runSlowScrapers running multiple sources concurrently) often process
 * events with identical `raw_date_text`. Without dedup, each parallel event
 * fires its own DeepSeek HTTP request even though the answer would be the
 * same. With dedup, the first call's promise is shared with all subsequent
 * callers in the same session.
 *
 * Scope: per scrape-session (i.e. one invocation of `runFastScrapers` or
 * `runSlowScrapers` — the orchestrator calls `clearScrapeSessionDedup()`
 * before kicking off the parallel sources). Dedup is intentionally NOT
 * persistent across cron ticks — `date_format_rules` covers cross-tick
 * caching.
 *
 * Errors: a rejected promise is shared with all awaiters within the same
 * session. Subsequent identical calls (after `clear`) retry. Within a
 * session, we do NOT retry on rejection — the throttle's exponential
 * backoff already handled transient errors before the promise resolved.
 */

let dedupMap = new Map<string, Promise<unknown>>();

/**
 * Reset the dedup map. Called at the start of each scrape-session
 * (`runFastScrapers` / `runSlowScrapers`) so a session's dedup state
 * doesn't leak to the next.
 */
export function clearScrapeSessionDedup(): void {
  dedupMap = new Map();
}

/**
 * Wrap a DeepSeek call with session-level dedup. If another caller in the
 * same session already kicked off the same `(source, rawText)` request, the
 * existing in-flight promise is returned. Otherwise `factory` runs and its
 * promise is cached for siblings.
 *
 * @param source — scraper source name (e.g. "sistic"). Different sources
 *                 with identical `rawText` are NOT dedup'd because their
 *                 prompts differ (source name is part of the system prompt).
 * @param rawText — the date text the factory will send to DeepSeek
 * @param factory — produces the underlying DeepSeek promise; only invoked
 *                  on first call for the (source, rawText) key.
 */
export function dedupedDeepSeekCall<T>(
  source: string,
  rawText: string,
  factory: () => Promise<T>,
): Promise<T> {
  // Use NUL byte as separator so a source name containing the separator
  // can't collide with another (source, rawText) pair.
  const key = `${source}\x00${rawText}`;
  const existing = dedupMap.get(key);
  if (existing) return existing as Promise<T>;
  const promise = factory();
  dedupMap.set(key, promise);
  return promise;
}
