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
import { fetchAllPages, inChunks } from "@sg-today/supabase-client";
import { startOfSgtDay } from "@sg-today/types";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { ENDED_GRACE_DAYS } from "./ended-grace.js";
import { supabase } from "./supabase.js";

/** An ended row (`ENDED_GRACE_DAYS`) not written for this many days is re-read once. */
export const RECHECK_DAYS = 30;

const DAY_MS = 86_400_000;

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

  const { rows } = await fetchAllPages(async (offset, pageSize) => {
    const all = supabase
      .from("events")
      .select("source_id", { count: "exact" })
      .eq("source", source);
    const { data, count, error } = await (knownEndOnly ? all.eq("is_recurring", false) : all)
      .or(ended)
      .gte("updated_at", checkedSince)
      // A stable order, or a row can come back on two pages (#466).
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    return { rows: data ?? [], total: count };
  });
  return new Set(rows.map((row) => row.source_id));
}

/**
 * How many source ids one read names. They travel in the GET URL, and 964 of
 * them made it ~35 KB, past the usual 8-16 KB limits. One row per id also keeps
 * each answer under MAX_ROWS_PER_READ, which truncates without an error.
 */
export const ID_CHUNK = 50;

/**
 * The PostgREST `or` filter for a one-off row that the site can still list on
 * the SGT day of `now`: an end since the last midnight, or a start since then
 * and no end (`getEvents`' window of today). Not since `now`, because an event
 * without a time is stored as midnight of its last day and is on all that day
 * (`isDateOnlyEnd`, #182). It does not hold for a recurring row, which the site
 * lists by its occurrences.
 */
export function notOverFilter(now: Date): string {
  const midnight = startOfSgtDay(now).toISOString();
  return `end_time.gte.${midnight},and(end_time.is.null,start_time.gte.${midnight})`;
}

/**
 * Of `ids`, those whose stored `source` row the site still lists
 * (`notOverFilter`).
 *
 * WHY (#127). sistic drops a listing entry once its end_time passes, so a long
 * closed show never becomes a new row. That also stopped every write to a row
 * that exists: when an entry's run moved into the past (a shortened run, or a
 * parse fix pulling a wrong future end back), the stored row kept its old
 * future end_time and the site kept listing the event as ongoing. The scraper
 * writes the ended entries this returns, and only those.
 *
 * BEST-EFFORT: a failed read returns `ifUnread`, by default an empty set, and the
 * caller writes no ended entry this run, which is what it did before. A caller
 * that would write over a row it was not told about passes its ids. The failure goes
 * to the digest as a structure warning.
 *
 * `exceptConfirmed`: leave out the rows whose time the operator confirmed. No write
 * moves that time (`confirmed-row.ts`), so a caller that asks which rows a guessed
 * date would harm has nothing to fear for them (#401).
 */
export async function loadUnendedRowIds(
  source: string,
  ids: readonly string[],
  ifUnread: readonly string[] = [],
  { exceptConfirmed = false } = {},
): Promise<Set<string>> {
  try {
    return await readUnendedRowIds(source, ids, exceptConfirmed);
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
    return new Set(ifUnread);
  }
}

/**
 * Of `ids`, those with a stored `source` row, on the site or not. All of them when the read
 * fails, and that goes to the digest: the caller must not write over a row it does not know.
 */
export async function loadStoredRowIds(
  source: string,
  ids: readonly string[],
): Promise<Set<string>> {
  try {
    const chunks = await inChunks(ids, ID_CHUNK, async (chunk) => {
      const { data, error } = await supabase
        .from("events")
        .select("source_id")
        .eq("source", source)
        .in("source_id", chunk);
      if (error) throw new Error(error.message);
      return data ?? [];
    });
    return new Set(chunks.flat().map((row) => row.source_id));
  } catch (err) {
    recordStructureWarning({
      source,
      selector: "stored-row read",
      detail: `stored-row read failed, so ${ids.length} events were not written this run, also new ones`,
      sample: err instanceof Error ? err.message : String(err),
      kind: "database",
    });
    return new Set(ids);
  }
}

async function readUnendedRowIds(
  source: string,
  ids: readonly string[],
  exceptConfirmed: boolean,
): Promise<Set<string>> {
  const notOver = notOverFilter(new Date());
  const chunks = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const listed = supabase
      .from("events")
      .select("source_id")
      .eq("source", source)
      .in("source_id", chunk)
      .or(notOver);
    // `neq` alone would also drop the rows without a status: NULL is not unequal.
    const { data, error } = await (exceptConfirmed
      ? listed.or("review_status.is.null,review_status.neq.confirmed")
      : listed);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  return new Set(chunks.flat().map((row) => row.source_id));
}
