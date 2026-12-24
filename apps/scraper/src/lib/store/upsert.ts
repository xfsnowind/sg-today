import { inChunks, readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "./supabase.js";
import { withdrawDateOutcome } from "../autofix/autofix-buffer.js";
import { loadCategoryKeywords, touchCategoryKeywords } from "../category/category-keyword-cache.js";
import { routeSuspiciousCategories, type WrittenRow } from "../category/route-suspicious.js";
import { applyOccurrenceAutoFix } from "../occurrences/occurrence-backstop.js";
import { ENDED_GRACE_DAYS } from "./ended-grace.js";
import { ID_CHUNK } from "./ended-rows.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../fetch/map-with-concurrency.js";
import { onSaleColumnEnabled } from "../onsale/on-sale-column.js";
import { recordOccurrenceFallback } from "../health/occurrence-fallback-stats.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import type { ConfirmedDrift } from "./confirmed-row.js";
import { UpsertEventsError } from "./upsert-error.js";
import { oneLine } from "./well-formed-text.js";
import {
  countWritten,
  keepFirstPerSourceId,
  planUpsert,
  selectBackstopTargets,
  type RepeatedEvent,
  type StoredRow,
} from "./upsert-plan.js";
import type { EventInsert, OccurrenceInsert, ScraperEvent } from "@sg-today/types";

/**
 * Write one source's batch. What each row carries is decided in
 * `upsert-plan.ts`; this function reads what the plan needs and sends it.
 *
 * `afterWrite` gets the events whose rows were written, so a caller's
 * follow-up writes (`persistPendingOccurrences`) also run for the groups that
 * committed before a later group failed. An event dropped for a repeated
 * `source_id` is not among them: its sessions would replace the kept event's.
 * Nor is a confirmed event whose stored sessions stay (#401).
 */
export async function upsertEvents(
  events: ScraperEvent[],
  { afterWrite }: { afterWrite?: (written: ScraperEvent[]) => Promise<void> } = {},
): Promise<{ created: number; updated: number }> {
  if (events.length === 0) return { created: 0, updated: 0 };

  const source = events[0].source;
  const { kept, repeats } = keepFirstPerSourceId(events);
  reportRepeats(source, repeats);

  // Before the stored rows are read, because it can wait minutes for DeepSeek: an event
  // that the operator confirms meanwhile must be seen as confirmed (#401).
  const { targets, skippedEnded } = selectBackstopTargets(kept, Date.now());
  if (skippedEnded > 0) {
    console.log(
      `[${source}] occurrence backstop skipped for ${skippedEnded} ended event(s) (over ${ENDED_GRACE_DAYS}d past their end; the Past archive shows no occurrences)`,
    );
  }
  await runOccurrenceBackstop(source, targets);

  // Issue #5 — the learned keywords, so the recompute reproduces DeepSeek's
  // correction instead of clobbering it (issue #7). A failed read is recorded
  // for the digest (#253) and costs no batch: the events are categorised by
  // the built-in keywords alone.
  const keywords = await loadCategoryKeywords().catch(() => []);
  const onSaleColumns = onSaleColumnEnabled();
  const stored = await readStoredRows(source, kept, onSaleColumns, events.length);
  const plan = planUpsert(kept, { source, stored, keywords, onSaleColumns, nowMs: Date.now() });
  reportConfirmedDrifts(source, plan.drifts);
  for (const ev of kept) {
    if (stored.get(ev.source_id)?.review_status === "confirmed") withdrawDateOutcome(ev);
  }

  const written = await sendRequests(plan.requests);
  await putBackForReview(
    source,
    written.rows.filter((row) => {
      const before = stored.get(row.source_id);
      return before && (before.reviewed_at ?? null) !== (row.reviewed_at ?? null);
    }),
  );
  // Firing telemetry for the learned anchors, after the categories they produced
  // are actually committed. Best-effort inside touchCategoryKeywords — a lost
  // timestamp must never fail a scrape.
  await touchCategoryKeywords(plan.firedKeywords);
  await routeSuspiciousCategories(written.rows, plan.hintLifted);
  await afterWrite?.(
    kept.filter((ev) => written.ids.has(ev.source_id) && !plan.keepSessionsOf.has(ev.source_id)),
  );

  const counts = countWritten(written.ids, stored);
  if (written.failures.length === 0) return counts;
  const landed =
    written.ids.size > 0 ? ` (${written.ids.size} of ${kept.length} rows written)` : "";
  // `events.length` (what the scraper handed over), so the failed scraper_runs
  // row records the fetched count rather than 0 — see upsert-error.ts.
  throw new UpsertEventsError(
    `upsertEvents failed: ${written.failures.join("; ")}${landed}`,
    events.length,
    counts,
  );
}

/**
 * Every dropped repeat is logged. One whose title or time differs from the kept
 * event is no repeat but a listed event the site does not get, so it goes to
 * the digest (#451). An identical one does not: meetup's paging repeats some
 * almost daily.
 */
function reportRepeats(source: string, repeats: RepeatedEvent[]): void {
  for (const { source_id, kept, dropped, identical } of repeats) {
    const drop = `${source_id} kept ${kept}, dropped ${dropped}`;
    console.warn(`[${source}] source_id repeated in one batch: ${drop}`);
    if (identical) continue;
    // One warning per dropped event: a joined list was cut after the second
    // name, and the digest counts the days in a row per warning.
    recordStructureWarning({
      source,
      selector: `${source_id} dropped ${dropped}`,
      detail:
        "a listed event was not written: an earlier event of this run with another title or " +
        "time has the same source_id",
      sample: drop,
      kind: "unwritten",
    });
  }
}

/**
 * A confirmed event keeps its time, so a real change of date upstream reaches the
 * site only when the operator confirms the event again. The digest tells them (#401).
 *
 * An event whose date text changed gets a line of its own, with its own count of days.
 * The others share one line per source: mostly the operator corrected how we read that
 * same text, and it reads the same way every day. A source that gives no date text can
 * have moved the event all the same, so they are named too. An event that is over needs
 * no line, unless this run read a time still ahead.
 */
function reportConfirmedDrifts(source: string, drifts: ConfirmedDrift[]): void {
  const times = ({ confirmed, read }: ConfirmedDrift) => `${confirmed}, reads ${read}`;
  for (const drift of drifts) {
    console.warn(`[${source}] confirmed ${named(drift)} keeps its time ${times(drift)}`);
    if (!drift.textChanged || drift.over) continue;
    recordStructureWarning({
      source,
      selector: "confirmed time",
      subject: drift.source_id,
      detail:
        `${named(drift)} is confirmed, but its listing now has another date text, so the site ` +
        "may show an old time (confirm it again on /admin/review if so)",
      sample: `confirmed ${times(drift)}`,
      kind: "unwritten",
    });
  }
  const sameText = drifts.filter((drift) => !drift.textChanged && !drift.over);
  if (sameText.length === 0) return;
  recordStructureWarning({
    source,
    selector: "confirmed times read differently",
    detail:
      "the site keeps the confirmed time of events that we read otherwise, from the date text " +
      "they were confirmed with or without one",
    sample: listWithin(
      SAMPLE_ROOM,
      sameText.map((drift) => `${named(drift)} ${times(drift)}`),
    ),
    kind: "unwritten",
  });
}

/** `"Jazz Night" (jazz0427)`: two events can share a title. */
const named = ({ title, source_id }: { title: string; source_id: string }): string =>
  `"${oneLine(title)}" (${source_id})`;

/** What `recordStructureWarning` keeps of a sample, less the count of the events not named. */
const SAMPLE_ROOM = 280;

/** `3 events: a; b; and 1 more`: as many of `names` as fit in `room` characters. */
function listWithin(room: number, names: string[]): string {
  let list = `${names.length} event${names.length === 1 ? "" : "s"}: ${names[0]}`;
  let named = 1;
  while (named < names.length && `${list}; ${names[named]}`.length <= room) {
    list += `; ${names[named++]}`;
  }
  return named < names.length ? `${list}; and ${names.length - named} more` : list;
}

/**
 * The stored rows of a batch, by `source_id`: what the plan's no-clobber
 * fallback falls back TO.
 *
 * #89 — its error used to be dropped, so a failed read wrote the scrape's nulls
 * over every stored image_url / on_sale_at / sold-out state and counted every
 * row as created (esplanade 2026-12-07: 964 found, 964 created, 0 updated,
 * though the batch held rows the previous run had updated). Lose the batch
 * loudly: the error carries `found`, the events the scraper handed over.
 */
async function readStoredRows(
  source: string,
  events: ScraperEvent[],
  onSaleColumns: boolean,
  found: number,
): Promise<Map<string, StoredRow>> {
  // #60 — the ticket-state columns are behind the flag because naming a column
  // the deployed schema lacks fails the WHOLE request and loses the batch
  // (verified in production 2026-08-11 for price_asked_at).
  //
  // The two branches each pass a LITERAL to `.select()` on purpose: postgrest-js
  // parses the column list in the type layer, so handing it a `string` variable
  // collapses the row type to `ParserError` and every field access fails to
  // compile. A ternary inside the call has the same problem.
  const query = (ids: string[]) => {
    const base = supabase.from("events");
    const selected = onSaleColumns
      ? base.select(
          "id, source_id, image_url, review_status, reviewed_at, start_time, end_time, raw_date_text, is_recurring, recurrence_pattern, schedule_pattern, is_free, price_min, price_max, currency, on_sale_at, is_sold_out, is_sold_out_known",
        )
      : base.select(
          "id, source_id, image_url, review_status, reviewed_at, start_time, end_time, raw_date_text, is_recurring, recurrence_pattern, schedule_pattern, is_free, price_min, price_max, currency",
        );
    return selected.eq("source", source).in("source_id", ids);
  };
  const ids = events.map((e) => e.source_id);
  const chunks = await inChunks(ids, ID_CHUNK, async (chunk) => {
    const { data, error } = await query(chunk);
    if (error) {
      throw new UpsertEventsError(
        `upsertEvents failed reading stored rows: ${error.message}`,
        found,
      );
    }
    return data ?? [];
  });
  return new Map(chunks.flat().map((row) => [row.source_id, row]));
}

/**
 * PR 6b of inline-autofix-removal: single-occurrence backstop for the
 * recurring events that came without occurrences, except the ones the operator
 * confirmed, whose time is known. Writes
 * `_pendingOccurrences` on the events themselves: the caller holds the same
 * objects, and its `afterWrite` (`persistPendingOccurrences`) stores what is
 * on them.
 *
 * Bounded parallelism (DEEPSEEK_CONCURRENCY): each event's backstop is
 * independent, and a `for await` here meant one 5-minute DeepSeek timeout
 * stalled every remaining recurring event in the batch. The throttle in
 * deepseek.ts still spaces request starts process-wide, so this widens
 * in-flight work without bursting past the API's RPM ceiling.
 */
async function runOccurrenceBackstop(source: string, targets: ScraperEvent[]): Promise<void> {
  const open = await inChunks(
    targets.map((ev) => ev.source_id),
    ID_CHUNK,
    (ids) => readUnconfirmed(source, ids),
  );
  const ask = new Set(open.flat());
  const unconfirmed = targets.filter((ev) => ask.has(ev.source_id));
  await mapWithConcurrency(unconfirmed, DEEPSEEK_CONCURRENCY, async (ev) => {
    // STAB-2 (round-7): isolate the backstop. It runs BEFORE the main upsert
    // and issues Supabase reads that THROW on a transport-level failure
    // (DNS/connection), which would otherwise abort upsertEvents and drop the
    // source's ENTIRE batch (recurring + non-recurring) for that tick. A
    // failed single-occurrence backstop must never cost the whole batch.
    // The run log names the event, the digest says that it happened (#690).
    try {
      await applyOccurrenceAutoFix(ev, ev.source);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[${ev.source}] occurrence auto-fix failed for "${ev.title?.slice(0, 60)}" (continuing): ${message}`,
      );
      recordStructureWarning({
        source: ev.source,
        selector: "occurrence backstop",
        detail:
          "the occurrence backstop threw — a recurring event whose dates did not parse gets " +
          "no session from it this run",
        sample: message,
        kind: "database",
      });
    }
  });
}

/**
 * The ids among `ids` (at most `ID_CHUNK`) whose event is not confirmed. A failed read
 * names none, as the backstop's other reads do: not knowing, it could pay for an answer
 * about an event whose time is settled. It never costs the batch.
 */
async function readUnconfirmed(source: string, ids: string[]): Promise<string[]> {
  try {
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id")
      .eq("source", source)
      .eq("review_status", "confirmed")
      .in("source_id", ids);
    if (error) throw new Error(readErrorMessage(error, status));
    const confirmed = new Set(data.map((row) => row.source_id));
    return ids.filter((id) => !confirmed.has(id));
  } catch (err) {
    const { message } = err as Error;
    console.warn(
      `[${source}] which events are confirmed: read failed, occurrence backstop skipped: ${message}`,
    );
    recordStructureWarning({
      source,
      selector: "occurrence backstop confirmed-events read",
      detail:
        "the read of which events are confirmed failed — occurrence backstop skipped, so a " +
        "recurring event whose dates did not parse gets no fallback date this run",
      sample: message,
      kind: "database",
    });
    return [];
  }
}

/**
 * The events that the operator confirmed between the read of the stored rows and the
 * write: `reviewed_at`, which no scrape writes, has changed. No wait for DeepSeek lies in
 * between, only one read per 50 events and the write itself, so it is a few seconds for the
 * largest source. An upsert takes no condition that could close it: PostgREST applies
 * filters to a PATCH, not to a POST. The write put our time over the operator's, which is
 * lost, so the row must not stay `confirmed`: from then on our time would be kept as theirs.
 *
 * One case is not seen: the group's upsert was committed and its answer was lost, so its
 * rows are not among those written (`sendRequests` reports the group as failed).
 */
async function putBackForReview(source: string, rows: WrittenEvent[]): Promise<void> {
  for (const row of rows) {
    // Not when the operator has confirmed it once more since.
    const { error } = await supabase
      .from("events")
      .update({ review_status: "needs_review" })
      .eq("id", row.id)
      .eq("reviewed_at", row.reviewed_at!);
    const what =
      `${named(row)} was confirmed while this run wrote it, and the run overwrote its time, ` +
      (error
        ? "and it could not be put back under needs_review"
        : "so it is back under needs_review");
    console.warn(`[${source}] ${what}`);
    recordStructureWarning({
      source,
      selector: "confirmed during the write",
      subject: row.source_id,
      detail: `${what} (confirm it again on /admin/review)`,
      ...(error ? { sample: error.message, kind: "database" } : { kind: "unwritten" }),
    });
  }
}

type WrittenEvent = WrittenRow & { reviewed_at: string | null };

/**
 * Send each request of the plan and collect the rows it wrote, with the DB ids
 * the category buffer updates by.
 *
 * The requests are not one transaction, so a failed one does not stop the rest:
 * every request is sent, the caller's later steps run over the rows that were
 * written, and the error is thrown last, counting what landed.
 */
async function sendRequests(
  requests: EventInsert[][],
): Promise<{ rows: WrittenEvent[]; ids: Set<string>; failures: string[] }> {
  const rows: WrittenEvent[] = [];
  const ids = new Set<string>();
  const failures: string[] = [];
  for (const request of requests) {
    const { data, error } = await supabase
      .from("events")
      .upsert(request, { onConflict: "source,source_id" })
      .select("id, source, source_id, title, description, category, is_free, reviewed_at");
    if (error) {
      failures.push(error.message);
      continue;
    }
    for (const row of request) ids.add(row.source_id);
    rows.push(...(data ?? []));
  }
  return { rows, ids, failures };
}

export async function upsertOccurrences(
  eventId: string,
  occurrences: OccurrenceInsert[],
): Promise<{ created: number }> {
  // Defensive dedup by (date, start_time). The DB constraint is
  // UNIQUE(event_id, date, start_time) (see migration
  // 20260501000000_widen_event_occurrences_unique.sql) so multi-show days
  // with distinct times INSERT cleanly, but parsers occasionally emit the
  // same (date, time) pair twice, which would 23505 the bulk insert.
  const seen = new Set<string>();
  const rows: Array<{
    event_id: string;
    date: string;
    start_time: string | null;
    end_time: string | null;
  }> = [];
  for (const o of occurrences) {
    const key = `${o.date}|${o.start_time ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      event_id: eventId,
      date: o.date,
      start_time: o.start_time ?? null,
      end_time: o.end_time ?? null,
    });
  }

  // Atomic replace: delete the event's old occurrences and insert the new set
  // inside ONE transaction (see migration replace_event_occurrences RPC). The
  // previous delete-then-insert was two round-trips — a failure between them
  // (crash / timeout / insert error) left the event with ZERO occurrences, and
  // since getEvents surfaces recurring events only via event_occurrences, the
  // event silently vanished from the site until the next successful scrape.
  const { error: rpcError } = await supabase.rpc("replace_event_occurrences", {
    p_event_id: eventId,
    p_rows: rows,
  });
  if (!rpcError) return { created: rows.length };

  // Fallback for when the migration hasn't been applied yet: the old,
  // non-atomic path. Loud warn AND count the hit (L7) so a prod DB missing the
  // RPC — which silently defeats the atomicity fix be9e6463 was meant to ship —
  // shows up in the digest health section rather than only in CI logs.
  recordOccurrenceFallback();
  console.warn(
    `[occurrences] replace_event_occurrences RPC unavailable (${rpcError.message}); falling back to non-atomic delete+insert`,
  );
  await supabase.from("event_occurrences").delete().eq("event_id", eventId);
  if (rows.length === 0) return { created: 0 };
  const { error } = await supabase.from("event_occurrences").insert(rows);
  if (error) throw error;
  return { created: rows.length };
}
