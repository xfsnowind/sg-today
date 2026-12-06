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
  /** The first url seen — kept for callers that read one. */
  url?: string;
  status?: number;
  error?: string;
  count?: number;
  /**
   * Distinct urls of this aggregated row, first-seen order, at most
   * `MAX_LISTED_URLS`. The row is keyed without the url, so before this field
   * three 404s on three different pages rendered as ONE url ×3 and the other
   * two pages were lost (esplanade, 2026-12-06).
   */
  urls?: string[];
  /** How many distinct urls there were in all — `urls` may be the first few. */
  urlCount?: number;
}

/** Urls listed per aggregated row; `urlCount` keeps the true total. */
export const MAX_LISTED_URLS = 5;

/** Keyed `source|status|error` so repeats aggregate into a count. */
const failures = new Map<string, FetchFailure>();
/** Every distinct url per key, so `urlCount` stays true past the listed few. */
const urlsByKey = new Map<string, Set<string>>();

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
    } else {
      failures.set(key, { ...f, count: 1 });
    }
    if (f.url) {
      let seen = urlsByKey.get(key);
      if (!seen) urlsByKey.set(key, (seen = new Set()));
      seen.add(f.url);
    }
  } catch {
    // Telemetry must never break a scrape.
  }
}

/** Snapshot and clear — called once per scrape by the orchestrator. */
export function drainFetchFailures(): FetchFailure[] {
  const out = [...failures.entries()].map(([key, f]) => {
    const seen = urlsByKey.get(key);
    if (!seen || seen.size === 0) return f;
    return { ...f, urls: [...seen].slice(0, MAX_LISTED_URLS), urlCount: seen.size };
  });
  failures.clear();
  urlsByKey.clear();
  return out;
}

/** Test helper: drop all recorded failures without returning them. */
export function resetFetchFailures(): void {
  failures.clear();
  urlsByKey.clear();
}
