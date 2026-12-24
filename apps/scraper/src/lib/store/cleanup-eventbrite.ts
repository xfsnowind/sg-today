/**
 * Eventbrite past-event purge.
 *
 * Per Eventbrite API Terms of Use §3.1:
 *   "you may store Site Content relating to future events, but you may not
 *    store any Site Content relating to events that have occurred in the past"
 *
 * Runs after each Eventbrite scrape and deletes any source=eventbrite row whose
 * event is over; the cascade FK clears dependent event_occurrences rows.
 */

import { fetchAllPages, inChunks } from "@sg-today/supabase-client";
import { DEFAULT_EVENT_DURATION_MS, isEventOver, startOfSgtDay } from "@sg-today/types";
import { DateTime } from "luxon";
import { ID_CHUNK } from "./ended-rows.js";
import { supabase } from "./supabase.js";
import { politeFetch } from "../fetch/fetch.js";
import { mapWithConcurrency } from "../fetch/map-with-concurrency.js";
import {
  type FetchFailure,
  pagesMoved,
  recordSweepFailures,
} from "../health/fetch-failure-stats.js";
import { fromSGTWallClock, sgtDate, sgtInstant } from "../dates/sgt-time.js";
import {
  EVENTBRITE_SWEEP_BUDGET_SELECTOR,
  recordStructureWarning,
} from "../health/structure-warnings.js";

const PRUNE_CONCURRENCY = 5;
/** Pages the 404 sweep HEADs a run, at most. */
const PRUNE_LIMIT = 500;
const PRUNE_FETCH_TIMEOUT_MS = 8_000;

/**
 * A cleanup step whose database call failed (#116). Both steps used to log the
 * error and return a count of 0, so a ToS purge the database refused read the
 * same as one with nothing to delete, and the digest never heard of either.
 * `count` is the calls that failed; `error` is the first one (cancel) or all of them.
 */
export interface EventbriteCleanupFailure {
  step: "purge" | "sweep-read" | "cancel";
  error: string;
  count: number;
}

/** One run's purge and 404 sweep, as the digest reports them: null = its DB call failed and did nothing. */
export interface EventbriteCleanup {
  deleted: number | null;
  checked: number | null;
  cancelled: number;
  failures: EventbriteCleanupFailure[];
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * HEAD-check active Eventbrite events with a future end_time and mark 404s as
 * `status='cancelled'`. The web layer filters by `status='active'`
 * (packages/supabase-client/src/events.ts), so the rows leave the UI while
 * staying in the DB for audit.
 *
 * Needed because Eventbrite's search API returns only ~150 results per scrape
 * while our DB accumulates more, and organizers can delete or unlist events
 * between runs — the next scrape never sees the deletion, so the row lingers
 * with a future end_time and its link 404s for users.
 *
 * Only an explicit 404 counts as authoritative deletion, unless most pages
 * answer 404 (`pagesMoved`): then nothing is cancelled. Any other non-2xx
 * (403, 429, 5xx) or a network failure leaves the row alone but is recorded
 * via `recordSweepFailures`, so a block on our egress IP reaches the digest
 * instead of reading as "every event still exists". A few failures among the
 * pages are recorded `scattered`, which the digest watches without escalating;
 * any 403 or more than a tenth of the pages is a block and escalates.
 *
 * At most `PRUNE_LIMIT` rows a run (#288). Past that, the rows are split, in
 * id order, into windows of `PRUNE_LIMIT`, and each SGT day checks the next
 * one, the last window filled from the start of the order, so every run
 * checks `PRUNE_LIMIT` rows, a row waits about `ceil(total / PRUNE_LIMIT)`
 * days (see `sweepWindow` for when it waits longer), and a re-run the same
 * day checks the same rows. The run records a `truncation: "budget"` warning
 * with the exact total: the cap is ours, so raising it is the fix. Without an
 * order and a count the sweep read whichever 500 rows the database returned,
 * mostly the same ones daily, and never said it had stopped.
 *
 * `checked` is null when the read failed: no row was checked, which a 0 would
 * pass off as an empty table.
 */
export async function pruneCancelledEventbriteEvents(): Promise<{
  checked: number | null;
  cancelled: number;
  failures: EventbriteCleanupFailure[];
}> {
  const nowIso = new Date().toISOString();
  const activeRows = (opts?: { count: "exact"; head: true }) =>
    supabase
      .from("events")
      .select("id, source_url", opts)
      .eq("source", "eventbrite")
      .eq("status", "active")
      .or(`end_time.is.null,end_time.gte.${nowIso}`);

  const counted = await activeRows({ count: "exact", head: true });
  if (counted.error || counted.count == null) {
    return sweepReadFailed(counted.error?.message ?? "the row count came back empty");
  }
  const total = counted.count;
  if (total === 0) return { checked: 0, cancelled: 0, failures: [] };

  const page = sweepWindow(total, nowIso);
  const read = await activeRows()
    .order("id")
    .range(page.from, page.from + PRUNE_LIMIT - 1);
  if (read.error) return sweepReadFailed(read.error.message);
  let events = read.data ?? [];
  // The last window holds only the rows left over: fill it from the start of
  // the id order, so every run checks min(PRUNE_LIMIT, total) rows.
  const short = Math.min(PRUNE_LIMIT, total) - events.length;
  if (page.from > 0 && short > 0) {
    const wrap = await activeRows()
      .order("id")
      .range(0, short - 1);
    if (wrap.error) return sweepReadFailed(wrap.error.message);
    const seen = new Set(events.map((e) => e.id));
    events = [...events, ...(wrap.data ?? []).filter((e) => !seen.has(e.id))];
  }
  if (page.count > 1) {
    const detail =
      `404 sweep budget of ${PRUNE_LIMIT} a run: checked ${events.length} of ${total} ` +
      `active future rows, so a row waits about ${page.count} days between checks`;
    console.error(`[eventbrite-cleanup] ${detail} (window ${page.index + 1} of ${page.count})`);
    recordStructureWarning({
      source: "eventbrite",
      selector: EVENTBRITE_SWEEP_BUDGET_SELECTOR,
      detail,
      truncation: "budget",
    });
  }
  if (events.length === 0) return { checked: 0, cancelled: 0, failures: [] };

  let cancelled = 0;
  let cancelFailure: EventbriteCleanupFailure | null = null;
  let requested = 0;
  const failed: Array<Omit<FetchFailure, "count">> = [];
  const gone: Array<{ id: string; url: string }> = [];
  await mapWithConcurrency(events, PRUNE_CONCURRENCY, async (e) => {
    if (!e.source_url) return;
    // Strip our affiliate / utm querystring before checking — eventbrite
    // 404s on unknown ?aff= when the underlying event is also missing,
    // and we want to verify the canonical URL only.
    const cleanUrl = e.source_url.split("?")[0] ?? e.source_url;
    requested++;
    let status: number;
    try {
      const res = await politeFetch(cleanUrl, {
        method: "HEAD",
        redirect: "follow",
        signal: AbortSignal.timeout(PRUNE_FETCH_TIMEOUT_MS),
      });
      status = res.status;
    } catch (err) {
      failed.push({ source: "eventbrite", url: cleanUrl, error: errorText(err) });
      return;
    }
    if (status === 404) {
      gone.push({ id: e.id, url: cleanUrl });
    } else if (status < 200 || status > 299) {
      failed.push({ source: "eventbrite", url: cleanUrl, status });
    }
  });
  // Most pages answering 404 is a change of the site, not that many deleted
  // events (#490): nothing is cancelled, and the digest escalates.
  if (pagesMoved(gone.length, requested - failed.length)) {
    failed.push(...gone.map(({ url }) => ({ source: "eventbrite", url, status: 404 })));
    gone.length = 0;
  }
  recordSweepFailures(failed, requested);
  const writes = await mapWithConcurrency(gone, PRUNE_CONCURRENCY, (e) => markCancelled(e.id));
  for (const error of writes) {
    if (error === null) cancelled++;
    else if (cancelFailure) cancelFailure.count++;
    else cancelFailure = { step: "cancel", error: errorText(error), count: 1 };
  }
  return { checked: events.length, cancelled, failures: cancelFailure ? [cancelFailure] : [] };
}

/**
 * Where, in id order, this run's sweep starts: window `day mod count` of
 * `count` windows, `day` being the SGT calendar day. Stateless, as no column
 * says when a row was last checked. While the total holds, a row waits at
 * most `count` days. It is not exact under churn: ids are random uuids, so a
 * row added or removed ahead of a window edge moves the rows behind it, and a
 * total crossing a multiple of `PRUNE_LIMIT` changes `count` and restarts the
 * rotation, so a row can wait a few cycles. The window index changes only
 * with `count`: an offset of `day * PRUNE_LIMIT mod total` jumps on every
 * change of the total, which in a simulation of daily churn left a quarter of
 * the waits over a cycle and up to 54 days (#393 review).
 */
function sweepWindow(
  total: number,
  nowIso: string,
): { index: number; count: number; from: number } {
  const count = Math.ceil(total / PRUNE_LIMIT);
  const day = DateTime.fromISO(sgtDate(nowIso), { zone: "utc" }).toMillis() / 86_400_000;
  const index = day % count;
  return { index, count, from: index * PRUNE_LIMIT };
}

function sweepReadFailed(message: string) {
  console.error("[eventbrite-cleanup] 404 sweep read failed:", message);
  return {
    checked: null,
    cancelled: 0,
    failures: [{ step: "sweep-read" as const, error: message, count: 1 }],
  };
}

/**
 * Soft-cancel one row: the error, or null when it was written. A failed write
 * is the database's failure, not Eventbrite's, so it is returned for the
 * sweep's `cancel` failure and never recorded as a fetch failure.
 */
async function markCancelled(id: string): Promise<string | null> {
  let message: string;
  try {
    const { error } = await supabase.from("events").update({ status: "cancelled" }).eq("id", id);
    if (!error) return null;
    message = error.message;
  } catch (err) {
    message = errorText(err);
  }
  console.error(`[eventbrite-cleanup] Cancel write failed for ${id}:`, message);
  return message;
}

/**
 * Delete every Eventbrite row whose event is over, whatever its status and also
 * when the owner edited it: §3.1 has no exception for either.
 *
 * The rows a filter can judge and the rows read first take two steps, and a
 * failure of one does not stop the other. `deleted` is null when something failed and nothing
 * was deleted, so a refused purge never reads as "nothing ended".
 */
export async function purgePastEventbriteEvents(): Promise<{
  deleted: number | null;
  failures: EventbriteCleanupFailure[];
}> {
  const nowIso = new Date().toISOString();
  const midnightIso = startOfSgtDay(new Date(nowIso)).toISOString();
  const ended = await deleteEndedRows(nowIso, midnightIso);
  const readFirst = await deleteRowsReadFirst(nowIso, midnightIso);
  const deleted = ended.deleted + readFirst.deleted;
  const errors = [...ended.errors, ...readFirst.errors];

  for (const error of errors) console.error("[eventbrite-cleanup] Error:", error);
  if (deleted > 0 || errors.length === 0) {
    console.log(
      `[eventbrite-cleanup] Deleted ${deleted} past Eventbrite events (per API ToS §3.1)`,
    );
  }
  if (errors.length === 0) return { deleted, failures: [] };
  return {
    deleted: deleted || null,
    failures: [{ step: "purge", error: [...new Set(errors)].join("; "), count: errors.length }],
  };
}

interface Purged {
  deleted: number;
  errors: string[];
}

async function deleteEndedRows(nowIso: string, midnightIso: string): Promise<Purged> {
  const { data, error } = await supabase
    .from("events")
    .delete({ count: "exact" })
    .eq("source", "eventbrite")
    .lt("end_time", nowIso)
    .neq("end_time", midnightIso)
    .select("id");
  return error ? { deleted: 0, errors: [error.message] } : { deleted: data.length, errors: [] };
}

interface UndecidedRow {
  id: string;
  start_time: string;
  end_time: string | null;
  is_recurring: boolean;
  event_occurrences: Array<{ date: string; start_time: string | null; end_time: string | null }>;
}

/**
 * The rows that no PostgREST filter can judge: without an end, for which
 * `end_time < now` never holds (#580), and with an end at the last midnight,
 * which is a last day still on or the moment a party was over (#182). They are
 * read first and deleted by id. The delete repeats the conditions on the row,
 * which the admin page may have edited since the read.
 */
async function deleteRowsReadFirst(nowIso: string, midnightIso: string): Promise<Purged> {
  const nowMs = Date.parse(nowIso);
  const startedBefore = new Date(nowMs - DEFAULT_EVENT_DURATION_MS).toISOString();
  const undecided = `end_time.eq.${midnightIso},and(end_time.is.null,start_time.lt.${startedBefore})`;
  let over: string[];
  try {
    const { rows } = await fetchAllPages<UndecidedRow>(async (offset, pageSize) => {
      const { data, count, error } = await supabase
        .from("events")
        .select(
          "id, start_time, end_time, is_recurring, event_occurrences(date, start_time, end_time)",
          { count: "exact" },
        )
        .eq("source", "eventbrite")
        .or(undecided)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) throw new Error(error.message);
      return { rows: data ?? [], total: count };
    });
    const isOver = (row: UndecidedRow) =>
      row.end_time
        ? isEventOver({ ...row, source: "eventbrite" }, nowMs)
        : isOverWithoutEnd(row, nowMs);
    over = rows.filter(isOver).map((row) => row.id);
  } catch (err) {
    return {
      deleted: 0,
      errors: [`reading the rows without an end or until midnight: ${errorText(err)}`],
    };
  }

  const purged: Purged = { deleted: 0, errors: [] };
  await inChunks(over, ID_CHUNK, async (ids) => {
    const { data, error } = await supabase
      .from("events")
      .delete()
      .in("id", ids)
      .or(undecided)
      .select("id");
    if (error) {
      purged.errors.push(`deleting the rows without an end or until midnight: ${error.message}`);
    } else purged.deleted += data.length;
  });
  return purged;
}

/**
 * Over by the site's rule for a row without an end (`isEventOver`), and with
 * every session over too: `start_time` can be the first of many, and nothing
 * moves it on once the search stops returning the event. The stored sessions
 * decide, not `is_recurring`, which `demoteOrphanRecurring` clears on rows that
 * have some. A row that still has the flag and no session is kept, since
 * nothing says when its last session is. There are few: the same run clears the
 * flag of such a row before the purge, unless that write or the sessions'
 * failed, and it then goes by its start.
 */
function isOverWithoutEnd(row: UndecidedRow, nowMs: number): boolean {
  const sessions = row.event_occurrences;
  const over = isEventOver({ start_time: row.start_time, source: "eventbrite" }, nowMs);
  if (!over || (row.is_recurring && sessions.length === 0)) return false;
  // The purge runs at 03:00, when a session of last night can still be on: one
  // without an end for the default duration, any other until its end.
  const firstOpenDay = sgtDate(new Date(nowMs - DEFAULT_EVENT_DURATION_MS).toISOString());
  return sessions.every(({ date, start_time, end_time }) => {
    if (date >= firstOpenDay) return false;
    if (!end_time) return true;
    const start = start_time ?? sgtInstant(row.start_time).toFormat("HH:mm");
    // Any end before the start is the next day's, a camp's 10:00 too, which
    // `sessionEndIso` puts on the day itself: a wrong guess here deletes the row.
    const days = end_time < start ? 1 : 0;
    return fromSGTWallClock(`${date}T${end_time}`).plus({ days }).toMillis() < nowMs;
  });
}
