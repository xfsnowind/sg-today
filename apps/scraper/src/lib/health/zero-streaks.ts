/**
 * Consecutive-zero-day streaks per source, read from `scraper_runs` history.
 *
 * WHY THIS EXISTS: the digest is stateless per-run, so on its own it can only
 * ever say "this source found 0 events today". That line is identical on day 1
 * and on day 60, so it reads as steady-state noise and gets ignored — which is
 * exactly what happened: sportshub (60d), esplanade (56d), heritage-museum and
 * heritage-fest (41d) and mandai (39d) each returned 0 with
 * `status: "success"` and no `error_message`, every single day, and every
 * workflow run was green. The streak is the difference between a blip and an
 * outage, and it is the only field here that makes the warning actionable.
 *
 * Sources known to legitimately return 0 are NOT filtered out of the digest —
 * see `KNOWN_EMPTY_SOURCES`.
 */
import { readErrorMessage } from "@sg-today/supabase-client";

/**
 * Sources that legitimately return 0 events and must NOT be reported as a
 * possible selector break.
 *
 * `activesg` is a deliberate stub: ActiveSG's events come from a HubSpot
 * endpoint (`/_hcms/api/evnetsCalendarData`) that needs full page context
 * (cookies + CSRF), so `scrapeActiveSG` logs a diagnostic and returns 0 by
 * design — it has never produced an event in 190+ logged runs. Left in the
 * generic zero-found list it consumed one of six alert slots every single day,
 * diluting five real outages.
 *
 * It is still REPORTED, under "Expected empty" — a warning that gets silently
 * filtered is a warning nobody can act on, and if activesg is ever wired up
 * for real, an operator needs to see that it is still returning nothing.
 */
export const KNOWN_EMPTY_SOURCES: ReadonlySet<string> = new Set(["activesg"]);

/** How far back to scan. A streak longer than this is reported as `>= CAP`. */
export const STREAK_SCAN_DAYS = 90;

/** SGT calendar day for an instant — streaks are counted in local scrape days. */
function sgtDay(iso: string): string {
  return new Date(new Date(iso).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Count consecutive SGT days (ending today, walking backwards) on which every
 * successful run of `source` found 0 events.
 *
 * Counting DAYS rather than ROWS matters: a source can run more than once per
 * day (manual dispatch, a re-run after a failure), and a row-based count would
 * inflate the streak. A day with ANY non-zero run breaks the streak.
 */
type RunRow = { source: string; started_at: string; events_found: number | null; status: string };

export function computeStreaksFromRows(rows: RunRow[], todayIso: string): Record<string, number> {
  const perSourceDay = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (r.status !== "success") continue;
    const day = sgtDay(r.started_at);
    const days = perSourceDay.get(r.source) ?? new Map<string, number>();
    // Max across runs in the same day: one good run means the day is not dry.
    days.set(day, Math.max(days.get(day) ?? 0, r.events_found ?? 0));
    perSourceDay.set(r.source, days);
  }

  const streaks: Record<string, number> = {};
  for (const [source, days] of perSourceDay) {
    let streak = 0;
    const cursor = new Date(`${todayIso}T00:00:00Z`);
    for (let i = 0; i < STREAK_SCAN_DAYS; i++) {
      const key = cursor.toISOString().slice(0, 10);
      const found = days.get(key);
      // A day with no run at all is skipped rather than treated as dry (the
      // cron may not have fired); only an observed zero extends the streak.
      if (found === undefined) {
        cursor.setUTCDate(cursor.getUTCDate() - 1);
        continue;
      }
      if (found > 0) break;
      streak++;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    if (streak > 0) streaks[source] = streak;
  }
  return streaks;
}

/**
 * `readError` set: the `scraper_runs` read failed and `streaks` is empty. A
 * bare `{}` was also the answer when no source is dry, so the digest called a
 * long outage a quiet day and never said the read failed (#238).
 */
export interface ZeroStreaksRead {
  streaks: Record<string, number>;
  readError?: string;
}

/**
 * Fetch recent `scraper_runs` and compute per-source zero-day streaks.
 *
 * Best-effort: telemetry must never fail a scrape whose events are already
 * committed. On error it returns no streaks and the error, which the digest
 * reports, rather than losing the email.
 */
export async function getZeroStreaks(todayIso?: string): Promise<ZeroStreaksRead> {
  const since = new Date(Date.now() - STREAK_SCAN_DAYS * 86_400_000).toISOString();
  try {
    // Imported lazily: `supabase.js` throws at module load when the service-role
    // env is absent, which would make the pure `computeStreaksFromRows` above
    // untestable in unit tests that have no DB credentials.
    const { supabase } = await import("../store/supabase.js");
    // Paged (#85): PostgREST clamps each response at db-max-rows (1000), and
    // 15 sources x 90 days is 1,350 rows. Exhaustion follows the exact `count`,
    // as in dedup.ts. `id` breaks ties: a run starts every source in one
    // Promise.allSettled, so `started_at` values can tie, and Postgres keeps no
    // fixed order for tied rows across OFFSET pages.
    const PAGE_SIZE = 1000;
    const rows: RunRow[] = [];
    for (;;) {
      const { data, error, count, status } = await supabase
        .from("scraper_runs")
        .select("source,started_at,events_found,status", { count: "exact" })
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .order("id", { ascending: true })
        .range(rows.length, rows.length + PAGE_SIZE - 1);
      // A partial read would under-report streaks, so a failed page reports none.
      if (error || !data) {
        // postgrest-js gives `{ message: "" }` for a non-OK response with an
        // empty body (a gateway 502/504), so the status names it instead.
        const readError = error ? readErrorMessage(error, status) : "no data";
        console.warn(`[zero-streaks] could not read scraper_runs: ${readError}`);
        return { streaks: {}, readError };
      }
      if (data.length === 0) break;
      rows.push(...data);
      if (rows.length >= (count ?? 0)) break;
    }
    const today = todayIso ?? new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    return { streaks: computeStreaksFromRows(rows, today) };
  } catch (err) {
    console.warn(`[zero-streaks] unexpected error: ${err}`);
    return { streaks: {}, readError: String(err) };
  }
}
