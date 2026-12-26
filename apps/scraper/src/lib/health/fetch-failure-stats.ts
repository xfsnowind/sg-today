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
  /**
   * Every distinct url, first-seen order, at most `MAX_TRACKED_URLS`. Not
   * rendered: `lib/health/health-history.ts` stores it so the next digest can say
   * which urls are new and how many went away. A diff of the listed few would
   * invent changes (esplanade had 12 404s and showed 5).
   */
  allUrls?: string[];
  /**
   * Set by a caller that requested many pages and judged these failures too
   * few to be a block: `checked` is how many it requested. The digest files the
   * row under Watch and keeps it out of the subject line. The Eventbrite 404
   * sweep HEADs up to 500 pages a run, and one timeout among them is network
   * weather, not an outage (PR #219 review). Set only by `recordSweepFailures`.
   */
  scattered?: { checked: number };
  /**
   * Set on a sweep's 404s when most of its pages answered 404: not a few
   * deleted events but a changed address (#442). `checked` is how many pages
   * answered. The digest escalates it. Set only by `recordSweepFailures`.
   */
  moved?: { checked: number };
}

/** Urls listed per aggregated row; `urlCount` keeps the true total. */
export const MAX_LISTED_URLS = 5;

/**
 * Urls kept per row for the run-to-run diff. Bounds the stored row when a
 * whole site blocks us (esplanade reads up to 1,200 detail pages); past it the
 * diff is approximate and `urlCount` still holds the true total.
 */
export const MAX_TRACKED_URLS = 500;

/**
 * Keyed `source|status|error|scattered or moved` so repeats aggregate into a
 * count, and a row that only watches never absorbs one that escalates.
 */
const failures = new Map<string, FetchFailure>();
/** Every distinct url per key, so `urlCount` stays true past the listed few. */
const urlsByKey = new Map<string, Set<string>>();

const keyOf = (f: Omit<FetchFailure, "count">): string =>
  `${f.source}|${f.status ?? ""}|${f.error ?? ""}|${f.scattered ? "scattered" : f.moved ? "moved" : ""}`;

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
    const key = keyOf(f);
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

/**
 * Whether the site refused us, by a block or a rate limit. More requests make that worse, so the
 * caller asks for nothing more this run.
 */
export const isRefusal = (status: number | undefined): boolean => status === 403 || status === 429;

/**
 * Past this share of the pages requested, a sweep's failures read as a block
 * and escalate the digest. A block fails nearly every request once it starts (a
 * CloudFront wall, a rate limit that kicks in mid-sweep), while network weather
 * on a CI runner fails a handful of 500 (well under 1%). 10% sits far from
 * both, so neither a bad day nor a real block lands on the wrong side.
 */
const BLOCK_SHARE = 0.1;

/**
 * More than this share of a sweep's pages answering 404 means their address
 * changed, given at least `MOVED_MIN_PAGES` of them: with two or three pages,
 * two deleted events are most of them.
 */
const MOVED_SHARE = 0.5;
const MOVED_MIN_PAGES = 5;

/**
 * Whether `gone` pages answering 404, of the `answered` ones, mean that their
 * address changed. A refused or timed-out page says nothing about the others,
 * so it is not in `answered`.
 */
export const pagesMoved = (gone: number, answered: number): boolean =>
  gone >= MOVED_MIN_PAGES && gone > answered * MOVED_SHARE;

/** How many pages failed: a page requested twice is one page, as in `urlCount`. */
const pageCount = (failed: Array<Omit<FetchFailure, "count">>): number =>
  new Set(failed.map((f) => f.url ?? f)).size;

/**
 * Record the failed fetches of a sweep: a caller that requests many pages per
 * run (`requested` distinct ones, failures included), where one timeout among
 * them is network weather, not an outage. Any 403, or more than `BLOCK_SHARE`
 * of the pages, is a block and escalates; fewer are recorded `scattered`, which
 * the digest watches without escalating. A 404 is a deleted page with its own
 * no-action section, so it is left out of that judgement, unless most pages that
 * answer say 404: then they are recorded `moved`, which escalates.
 *
 * `fewEscalate`: a few failures escalate like a block, for a caller that loses more
 * than a detail with each page, or that stopped at a refusal. `answered`: how many
 * pages answered, a 404 included, for a caller that asks a failed page again.
 */
export function recordSweepFailures(
  failed: Array<Omit<FetchFailure, "count">>,
  requested: number,
  { fewEscalate = false, ...sweep }: { fewEscalate?: boolean; answered?: number } = {},
): void {
  const refused = failed.filter((f) => f.status !== 404);
  const blocked =
    fewEscalate ||
    refused.some((f) => f.status === 403) ||
    pageCount(refused) > requested * BLOCK_SHARE;
  const answered = sweep.answered ?? requested - pageCount(refused);
  const moved = pagesMoved(pageCount(failed.filter((f) => f.status === 404)), answered);
  // A marked row an earlier sweep left takes this sweep's pages too, as its
  // count takes this sweep's failures: eventbrite's detail requests and its
  // 404 sweep share rows (#289).
  const joined = new Set<string>();
  for (const f of failed) {
    const row: typeof f =
      f.status === 404
        ? { ...f, ...(moved && { moved: { checked: answered } }) }
        : { ...f, ...(!blocked && { scattered: { checked: requested } }) };
    const key = keyOf(row);
    const earlier = failures.get(key);
    if (earlier && !joined.has(key)) {
      if (earlier.scattered) earlier.scattered = { checked: earlier.scattered.checked + requested };
      if (earlier.moved) earlier.moved = { checked: earlier.moved.checked + answered };
    }
    joined.add(key);
    recordFetchFailure(row);
  }
}

/** Snapshot and clear — called once per scrape by the orchestrator. */
export function drainFetchFailures(): FetchFailure[] {
  const out = [...failures.entries()].map(([key, f]) => {
    const seen = urlsByKey.get(key);
    if (!seen || seen.size === 0) return f;
    const all = [...seen];
    return {
      ...f,
      urls: all.slice(0, MAX_LISTED_URLS),
      urlCount: seen.size,
      allUrls: all.slice(0, MAX_TRACKED_URLS),
    };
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
