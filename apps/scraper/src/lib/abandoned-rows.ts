/**
 * Report rows the upstream listing has stopped mentioning (#60 follow-up).
 *
 * WHY THIS IS A FOURTH FAILURE CATEGORY. We already report three: a fetch that
 * was refused (`fetch-failure-stats.ts`), a source that returned nothing for N
 * days (`zero-streaks.ts`), and a parser whose expected markup vanished
 * (`structure-warnings.ts`). This is none of them — the fetch succeeded, the
 * parse succeeded, the source yields a healthy number of events, and yet
 * specific rows have silently stopped tracking reality.
 *
 * The mechanism, found 2026-09-03 while building #60 and by no alert at all:
 * `UNIQUE(source, source_id)` treats the upstream slug as a permanent identity,
 * but a CMS can change how it generates slugs. thekallang.com.sg did on
 * 2026-08-24 — `bts-world-tour-arirang-singapore` became
 * `bts-world-tour--arirang--in-singapore`, because the new pipeline replaces
 * each punctuation character individually instead of collapsing runs
 * (`'Arirang'` contributes two hyphens; `Guns N'` contributes one). The upsert
 * then creates a NEW row and the old one is never touched again — while
 * keeping `status: "active"` and a future `start_time`, so it stays on the
 * site. Nine such rows were live, BTS among them: 71 days untouched, with a
 * start date one day off the live listing's.
 *
 * DETECTION ONLY, deliberately. Auto-retiring these rows needs a hysteresis
 * rule (absent for N consecutive runs) plus a hard guard against acting on an
 * empty or partial listing — one upstream 403 would otherwise retire the whole
 * source, which is the same mistake as hiding a real outage in
 * `KNOWN_EMPTY_SOURCES`. Designing that needs measured data on how much the
 * listing actually fluctuates, and this reporting is what produces it.
 */
import { supabase } from "./supabase.js";
import { recordStructureWarning } from "./structure-warnings.js";

/** 1000 matches the default `db-max-rows`; the cap allows 50k rows per source. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;
/** Rows named in the digest excerpt. The count is always the true total. */
const SAMPLE_LIMIT = 4;

const DAY_MS = 86_400_000;

type StaleRow = { source_id: string; title: string; start_time: string; updated_at: string };

/**
 * Compare the ids this run actually saw against the source's future active
 * rows, and report the difference.
 *
 * `seenIds` must be every id the listing produced THIS run, and the caller must
 * pass it only after a successful parse. An empty set is treated as "we learned
 * nothing" and reports nothing — see the guard below.
 *
 * Best-effort: this is telemetry, so a read failure must never fail a scrape
 * that has already fetched and upserted its events.
 */
export async function reportAbandonedRows(source: string, seenIds: Set<string>): Promise<void> {
  // 🚨 An empty listing makes EVERY row look abandoned. That is a fetch or
  // parse failure — already covered by fetch-failure-stats and the per-source
  // zero-event alerts — not a mass cancellation. Reporting it here would
  // produce a line claiming dozens of dead shows on every upstream hiccup, and
  // an alert that cries wolf is an alert the operator learns to skip.
  if (seenIds.size === 0) return;

  try {
    const stale = await readStaleRows(source, seenIds);
    if (stale.length === 0) return;

    const now = Date.now();
    const excerpt = stale
      .slice(0, SAMPLE_LIMIT)
      .map((r) => {
        const days = Math.floor((now - new Date(r.updated_at).getTime()) / DAY_MS);
        return `${r.source_id} (${r.title.slice(0, 40)}, ${days}d stale)`;
      })
      .join("; ");

    recordStructureWarning({
      source,
      selector: "abandonedRows",
      detail:
        `${stale.length} future active rows are no longer in the upstream listing — ` +
        `they will never be updated again. Likely an upstream id/slug change.`,
      sample: excerpt.slice(0, 380),
    });
  } catch (err) {
    console.warn(
      `[abandoned-rows] check failed for ${source}:`,
      err instanceof Error ? err.message : String(err),
    );
  }
}

async function readStaleRows(source: string, seenIds: Set<string>): Promise<StaleRow[]> {
  const stale: StaleRow[] = [];
  // Only rows whose event has NOT happened yet. A past event legitimately
  // drops out of an upcoming-events listing, and reporting those would bury
  // the real signal under every show that ever ran.
  const nowIso = new Date().toISOString();

  let received = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    // Step by rows RECEIVED: PostgREST clamps every response at db-max-rows,
    // so a fixed stride skips the gap between the clamp and the stride. Same
    // reasoning as category-keyword-cache.ts, which lost 445 of 1,445 rows to
    // exactly this.
    const { data, count, error } = await supabase
      .from("events")
      .select("source_id, title, start_time, updated_at", { count: "exact" })
      .eq("source", source)
      .eq("status", "active")
      .gt("start_time", nowIso)
      .range(received, received + PAGE_SIZE - 1);

    if (error) throw error;

    const batch = (data ?? []) as StaleRow[];
    received += batch.length;
    for (const row of batch) {
      if (!seenIds.has(row.source_id)) stale.push(row);
    }

    if (batch.length === 0) break;
    // Count-driven exhaustion: `batch.length < PAGE_SIZE` cannot tell a
    // full-but-clamped page from a short final page.
    if (count != null && received >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }
  return stale;
}
