/**
 * The last step of the daily run: hide the events that a second listing repeats.
 * `planDedup` decides from the rows; this file reads them, prints each decision
 * and writes the statuses that change.
 */
import { fetchAllPages, inChunks } from "@sg-today/supabase-client";
import { DESCRIBED } from "./lib/dedup/one-event.js";
import {
  type DedupRow,
  meetupsToRead,
  planDedup,
  pricesToRead,
  type SourceRun,
} from "./lib/dedup/plan.js";
import { supabase } from "./lib/store/supabase.js";

/** Keeps the `in` list of a request inside the URL limit. */
const ID_CHUNK = 100;

export async function dedup(): Promise<void> {
  console.log("[dedup] Starting cross-source deduplication...");

  const rows = await readRows();
  if (rows.length === 0) {
    console.log("[dedup] No events to deduplicate");
    return;
  }
  console.log(`[dedup] Fetched ${rows.length} active and duplicate events`);

  const descriptions = await readDescriptions(meetupsToRead(rows).map(({ id }) => id));
  for (const row of rows) row.description = descriptions.get(row.id);
  const prices = await readPrices(pricesToRead(rows).map(({ id }) => id));
  for (const row of rows) row.lowest = prices.get(row.id);

  const { decisions, duplicates, toHide, toShow } = planDedup(rows, await readRuns());
  for (const { line } of decisions) console.log(`[dedup] ${line}`);

  // Write only the rows whose status changes. Every write fires the
  // `events_updated_at` trigger, and same-source keeper selection reads
  // `updated_at`, so a row that keeps its status must not be rewritten. Hide
  // before reviving: a failed revive leaves a row hidden one more day, instead
  // of a pair showing twice.
  //
  // A failed write throws, so the daily run records dedupFailed and exits 1.
  // It used to be logged and the run reported success with the pair still on
  // the site twice (#129). A failed batch does not stop the other hide
  // batches: one timeout must not leave every later pair showing twice. Each
  // row then holds either its old status or this run's, and the next run
  // re-decides both. Any failed hide skips the revives, so a pair whose hide
  // failed never shows twice.
  const errors = await writeStatus(toHide, "duplicate");
  if (errors.length === 0) errors.push(...(await writeStatus(toShow, "active")));
  if (errors.length > 0) throw new Error(errors.join("; "));

  console.log(
    `[dedup] Done — ${duplicates.size} duplicates (${toHide.length} newly marked, ${toShow.length} revived)`,
  );
}

/**
 * Every row this run may hide or show, before it writes anything.
 *
 * `duplicate` rows compete as if active, so each run re-decides from scratch:
 * upsertEvents never resets a status, so a row left out once its keeper
 * delisted would stay hidden from the site forever. `cancelled` / `inactive`
 * rows stay out: a stale higher-priority one would win keeper selection
 * (which ranks by source only) and bury a valid active row (M5).
 *
 * A failed read throws and leaves every status as it was. This run used to
 * revive every duplicate BEFORE reading and then return on a read error, so
 * each pair it had hidden showed twice until the next good run (#78).
 *
 * This read MUST page. Un-paged, PostgREST clamped it at `db-max-rows` (1000)
 * and silently dropped the rest: on 2026-08-17, 1,000 of 11,743 rows. The cut
 * landed on 2026-05-10, so no later event was ever compared, and "Mindstone
 * Singapore August AI Meetup" showed twice while the log read healthy.
 *
 * The exact `count` ends the walk, never page fullness: a full-but-clamped page
 * looks like a short final page. The offset advances by the rows ACTUALLY
 * collected, so a server clamping below PAGE_SIZE cannot skip a window.
 */
async function readRows(): Promise<DedupRow[]> {
  const PAGE_SIZE = 1000;
  const rows: DedupRow[] = [];
  for (;;) {
    const { data, error, count } = await supabase
      .from("events")
      .select(
        "id, title, source, start_time, end_time, status, is_sold_out, source_url, updated_at, created_at",
        { count: "exact" },
      )
      .in("status", ["active", "duplicate"])
      .order("start_time", { ascending: true })
      // Breaks ties: many events start at the same moment, and without it a row
      // could come back on two pages while another came on none, so that the
      // second listing of the other one showed (#444).
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);

    if (error) throw new Error(`[dedup] Failed to fetch events: ${error.message}`);
    // An empty page ends the walk even when `count` disagrees (concurrent
    // deletes would otherwise spin here).
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (rows.length >= (count ?? 0)) break;
  }
  // An event stored meanwhile, with an earlier start, moves the last row of a page
  // onto the next one. Read twice, that row paired with itself and was hidden
  // (#769). The offset counts it twice, so it is dropped only here.
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/**
 * The descriptions that the plan reads, by the id of their event: those of the sources in
 * `DESCRIBED`, and of the rows with these ids. A read of their own, because no rule needs
 * the others, and each run would transfer them (#742).
 */
async function readDescriptions(ids: string[]): Promise<Map<string, string | null>> {
  const { rows } = await fetchAllPages(
    async (offset, pageSize) => {
      const { data, error, count } = await supabase
        .from("events")
        .select("id, description", { count: "exact" })
        .in("source", DESCRIBED)
        .in("status", ["active", "duplicate"])
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) throw new Error(`[dedup] Failed to fetch the descriptions: ${error.message}`);
      return { rows: data ?? [], total: count };
    },
    undefined,
    Infinity,
  );
  const more = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const { data, error } = await supabase.from("events").select("id, description").in("id", chunk);
    if (error) throw new Error(`[dedup] Failed to fetch the descriptions: ${error.message}`);
    return data ?? [];
  });
  return new Map([...rows, ...more.flat()].map(({ id, description }) => [id, description]));
}

/**
 * What the cheapest ticket of each event costs, without those whose price is not known. The
 * plan needs a dozen prices (#866, #896), and a column more in `readRows` would transfer 27,000.
 */
async function readPrices(ids: string[]): Promise<Map<string, DedupRow["lowest"]>> {
  const chunks = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const { data, error } = await supabase
      .from("events")
      .select("id, is_free, price_min, currency")
      .in("id", chunk);
    if (error) throw new Error(`[dedup] Failed to fetch the prices: ${error.message}`);
    return data ?? [];
  });
  return new Map(
    chunks.flat().flatMap(({ id, is_free, price_min, currency }) => {
      const price = is_free ? 0 : price_min;
      return price === null ? [] : [[id, { price, currency }] as const];
    }),
  );
}

/** The last runs, the newest first: 100 are about six daily runs of every source. */
async function readRuns(): Promise<SourceRun[]> {
  const { data, error } = await supabase
    .from("scraper_runs")
    .select("source, started_at, finished_at")
    .order("started_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`[dedup] Failed to fetch the runs: ${error.message}`);
  return data ?? [];
}

/** Writes every batch and returns the errors of the ones that failed. */
async function writeStatus(ids: string[], status: "active" | "duplicate"): Promise<string[]> {
  // Every id was read with the other status. Matching on it skips a row that
  // changed since the read, so a row cancelled meanwhile stays cancelled.
  const was = status === "active" ? "duplicate" : "active";
  const errors = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const { error } = await supabase
      .from("events")
      .update({ status })
      .eq("status", was)
      .in("id", chunk);
    return error ? [`[dedup] Update error (${status}): ${error.message}`] : [];
  });
  return errors.flat();
}
