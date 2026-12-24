/**
 * Rows a detail-page scraper may skip because the event is over.
 *
 * WHY. A scraper that reads a sitemap and then fetches each detail page under
 * a fixed budget spends that budget in sitemap order. esplanade's sitemap lists
 * the plain `/whats-on/<year>/` pages first, alphabetically, and most of a
 * year's pages are for shows that have closed — so on 2026-12-06 the 200-page
 * budget went entirely on re-reading 2026 shows, while every `/whats-on/2027/`
 * page and all 933 festival-and-series pages fell past it. Festival rows had
 * not been written since 2026-09-27 and only 6 esplanade rows were still live.
 * Skipping rows that ended is what frees the budget for pages that matter.
 *
 * Two guards keep a skip from freezing a row forever:
 *   - ENDED_GRACE_DAYS: an event that ended a day ago is still re-read, so a
 *     late schedule change or a timezone-edge end time is not cut off.
 *   - RECHECK_DAYS: the skip holds only while the row was WRITTEN recently
 *     (`updated_at` — the upsert bumps it on every write). An ended row is
 *     therefore re-read once per window. A date we parsed wrong would
 *     otherwise put a December show in March and stop us ever looking again —
 *     not hypothetical on esplanade, where five learned rules once read US
 *     M/D as D/M.
 *
 * 🔴 The filter runs in the QUERY, not in memory (same rule as
 * `on-sale-state.ts`): the point is to read only what we skip.
 *
 * BEST-EFFORT, the `loadKnownOnSaleIds` contract: the skip only SAVES requests,
 * so a failed read degrades to an empty set — "know nothing", fetch every
 * candidate the caller's budget allows — and is reported to the digest.
 */
import { fromISO } from "./sgt-time.js";
import { recordStructureWarning } from "./structure-warnings.js";
import { supabase } from "./supabase.js";

/** An event this many days past its end is skipped. */
export const ENDED_GRACE_DAYS = 7;
/** ...unless its row has not been written for this many days: then re-read once. */
export const RECHECK_DAYS = 30;

const DAY_MS = 86_400_000;
// 1000 matches the default `db-max-rows`; the cap allows 50k rows per source.
const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

/**
 * The test `loadEndedRowIds` runs in SQL, for an event already in memory: it
 * ended (end_time, or start_time when there is no end) more than
 * ENDED_GRACE_DAYS before `nowMs`. Strict, like the query's `lt`.
 *
 * An unreadable or missing time is NOT ended. Callers use this to skip work,
 * so "don't know" has to mean "do what you did before".
 */
export function hasEndedPastGrace(
  ev: { start_time?: string | null; end_time?: string | null },
  nowMs: number = Date.now(),
): boolean {
  const last = ev.end_time ?? ev.start_time;
  if (!last) return false;
  const dt = fromISO(last);
  if (!dt.isValid) return false;
  return dt.toMillis() < nowMs - ENDED_GRACE_DAYS * DAY_MS;
}

/**
 * Source ids for `source` whose event ended more than ENDED_GRACE_DAYS ago
 * (end_time, or start_time when there is no end) and whose row was written in
 * the last RECHECK_DAYS.
 *
 * `knownEndOnly`: leave out a row whose end_time does not say that the event is
 * over. With no end_time it can be an exhibition still on (natgallery stores
 * "no closing date" that way), and a recurring row's is that of one session:
 * "16, 23 & 30 Jan" has the end of 16 Jan.
 */
export async function loadEndedRowIds(
  source: string,
  opts: { knownEndOnly?: boolean } = {},
): Promise<Set<string>> {
  try {
    return await readEndedRowIds(source, opts.knownEndOnly ?? false);
  } catch (err) {
    console.error(
      `[ended-rows] read failed for ${source} — skipping nothing, every candidate is fetched:`,
      err instanceof Error ? err.message : String(err),
    );
    recordStructureWarning({
      source,
      selector: "ended-rows skip read",
      detail: "stored-row read failed, so this run requested the pages of ended events too",
      sample: err instanceof Error ? err.message : String(err),
      kind: "database",
    });
    return new Set();
  }
}

async function readEndedRowIds(source: string, knownEndOnly: boolean): Promise<Set<string>> {
  const now = Date.now();
  const endedBefore = new Date(now - ENDED_GRACE_DAYS * DAY_MS).toISOString();
  const checkedSince = new Date(now - RECHECK_DAYS * DAY_MS).toISOString();

  const ended = knownEndOnly
    ? `end_time.lt.${endedBefore}`
    : `end_time.lt.${endedBefore},and(end_time.is.null,start_time.lt.${endedBefore})`;

  const ids = new Set<string>();
  // Rows RECEIVED, not ids collected — see `on-sale-state.ts` for why a
  // `page * PAGE_SIZE` stride or `ids.size` both skip or re-read rows.
  let received = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = received;
    const rows = supabase
      .from("events")
      .select("source_id", { count: "exact" })
      .eq("source", source);
    const { data, count, error } = await (knownEndOnly ? rows.eq("is_recurring", false) : rows)
      .or(ended)
      .gte("updated_at", checkedSince)
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);

    const batch = data ?? [];
    for (const row of batch) ids.add(row.source_id as string);
    received += batch.length;

    if (batch.length === 0) break;
    // Count-driven exhaustion: a short page cannot be told from a clamped one.
    if (count != null && received >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }
  return ids;
}

// The ids travel in the GET URL: chunked like upsert.ts's stored-row read.
const ID_CHUNK = 50;

/**
 * Of `ids`, those whose stored `source` row the site still lists: end_time not
 * yet passed, or no end_time and not yet started (`getEvents`' window).
 *
 * WHY (#127). sistic drops a listing entry once its end_time passes, so a long
 * closed show never becomes a new row. That also stopped every write to a row
 * that exists: when an entry's run moved into the past (a shortened run, or a
 * parse fix pulling a wrong future end back), the stored row kept its old
 * future end_time and the site kept listing the event as ongoing. The scraper
 * writes the ended entries this returns, and only those.
 *
 * BEST-EFFORT: a failed read returns an empty set, and the caller writes no
 * ended entry this run, which is what it did before. Unlike `loadEndedRowIds`
 * nothing downstream shows a read that keeps failing, so the failure goes to
 * the digest as a structure warning.
 */
export async function loadUnendedRowIds(
  source: string,
  ids: readonly string[],
): Promise<Set<string>> {
  try {
    return await readUnendedRowIds(source, ids);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[ended-rows] read failed for ${source} — no ended entry corrects its stored row this run:`,
      message,
    );
    recordStructureWarning({
      source,
      selector: "ended-rows stored-row read",
      detail:
        `stored-row read failed — ${ids.length} ended entries not checked, ` +
        `so a stale future end_time may stay live`,
      sample: message,
      kind: "database",
    });
    return new Set();
  }
}

async function readUnendedRowIds(source: string, ids: readonly string[]): Promise<Set<string>> {
  const now = new Date().toISOString();
  const live = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from("events")
      .select("source_id")
      .eq("source", source)
      .in("source_id", ids.slice(i, i + ID_CHUNK))
      .or(`end_time.gte.${now},and(end_time.is.null,start_time.gte.${now})`);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) live.add(row.source_id as string);
  }
  return live;
}
