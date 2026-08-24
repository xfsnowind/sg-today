/**
 * Process-wide record of upstream fetches that were REJECTED (non-OK HTTP
 * status or a network/timeout error), so the digest can tell an operator the
 * difference between "the upstream refused us" and "the listing was empty".
 *
 * WHY: both outcomes previously produced `found: 0` with `status: "success"`.
 * heritage.sg started returning HTTP 403 to our CI egress IP (CloudFront
 * geo-block: 403 from a GitHub US runner, 200 from a Singapore IP) and the
 * scraper's `catch { return null }` turned that into a silent zero for 41 days.
 * A parse break and an access block need OPPOSITE fixes — new selectors vs a
 * new egress IP — so collapsing them into one number cost weeks of wrong
 * diagnosis.
 *
 * Mirrors the `deepseek-stats.ts` pattern: increments live at the call site,
 * the orchestrator drains once per scrape. Recording must NEVER throw — a
 * telemetry failure must not fail a scrape.
 */

export interface FetchFailure {
  source: string;
  url?: string;
  status?: number;
  error?: string;
  count?: number;
}

/** Keyed `source|status|error` so repeats aggregate into a count. */
const failures = new Map<string, FetchFailure>();

/**
 * Record one rejected fetch. Safe to call from inside a `catch`.
 *
 * Pass `status` for an HTTP rejection, `error` for a network/timeout failure.
 * Repeat calls with the same (source, status/error) increment `count` rather
 * than adding rows — heritage-fest paginates 17 pages, and 17 identical 403
 * lines would bury the signal it exists to surface.
 */
export function recordFetchFailure(f: Omit<FetchFailure, "count">): void {
  try {
    const key = `${f.source}|${f.status ?? ""}|${f.error ?? ""}`;
    const existing = failures.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + 1;
      return;
    }
    failures.set(key, { ...f, count: 1 });
  } catch {
    // Telemetry must never break a scrape.
  }
}

/** Snapshot and clear — called once per scrape by the orchestrator. */
export function drainFetchFailures(): FetchFailure[] {
  const out = [...failures.values()];
  failures.clear();
  return out;
}

/** Test helper: drop all recorded failures without returning them. */
export function resetFetchFailures(): void {
  failures.clear();
}
