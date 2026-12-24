import { inChunks, readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "./supabase.js";
import { tagAffiliateUrl } from "./affiliate.js";
import { categorizeEvent, withOwnFree } from "../category/categorize.js";
import { loadCategoryKeywords, touchCategoryKeywords } from "../category/category-keyword-cache.js";
import { enqueueSuspicious } from "../category/category-fix-buffer.js";
import { isSuspiciousCategory } from "../category/category-fix.js";
import { getCachedDeepSeekCategory } from "../deepseek/deepseek-category-cache.js";
import { recordCategoryCacheHit } from "../deepseek/deepseek-stats.js";
import { applyOccurrenceAutoFix } from "../autofix/inline-autofix.js";
import { ENDED_GRACE_DAYS, hasEndedPastGrace, ID_CHUNK } from "./ended-rows.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../fetch/map-with-concurrency.js";
import { onSaleColumnEnabled } from "../onsale/on-sale-column.js";
import { recordOccurrenceFallback } from "../health/occurrence-fallback-stats.js";
import { parseOccurrenceText } from "../occurrences/occurrence-text-parser.js";
import { fromISO, SGT } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { toWellFormedText, truncateWellFormed } from "./well-formed-text.js";
import { UpsertEventsError } from "./upsert-error.js";
import type { EventInsert, OccurrenceInsert, ScraperEvent, SchedulePattern } from "@sg-today/types";

/** A row before `upsertEvents` has categorized it. */
type UncategorizedInsert = Omit<EventInsert, "category">;

/**
 * I4 — derive a schema.org-style SchedulePattern from the scraper-provided
 * `recurrence_pattern` (the original cadence prose, e.g. "Every Wednesdays:
 * 7PM to 9PM"). Called inside upsertEvents for is_recurring events that
 * don't already carry a precomputed `schedule_pattern`. Returns `null` if
 * no cadence can be recognised — consumers fall back to inferring from the
 * flat `event_occurrences` rows.
 */
function deriveSchedulePattern(ev: UncategorizedInsert): SchedulePattern | null {
  if (ev.schedule_pattern) return ev.schedule_pattern;
  if (!ev.is_recurring) return null;
  const notes = ev.recurrence_pattern ?? "";
  const dateText = ev.raw_date_text ?? notes;
  if (!notes && !dateText) return null;
  const parsed = parseOccurrenceText(notes || dateText, dateText);
  return parsed?.schedulePattern ?? null;
}

/**
 * Strip transient scraper fields (prefixed with `_`) before the DB upsert, and
 * make every top-level string column well-formed UTF-16.
 *
 * 🚨 BY PREFIX, NOT BY NAME. This used to destructure `_pendingOccurrences`
 * explicitly while its comment already claimed it stripped "fields prefixed
 * with _". #61 added `_pendingOnSaleText`, which went straight through to
 * PostgREST — and an unknown column does NOT degrade: the whole request is
 * rejected (`Could not find the '_pendingOnSaleText' column of 'events'`) and
 * `upsertEvents` throws, losing the ENTIRE batch of 36 sportshub events.
 *
 * Every unit test still passed, because they all mock the upsert; only running
 * the scraper against the live API surfaced it. Enumerating names is a trap
 * that re-arms itself every time a scraper needs to stash something, so the
 * filter now matches the documented contract.
 */
function toEventInsert(ev: ScraperEvent): UncategorizedInsert {
  const record = ev as unknown as Record<string, unknown>;
  const keys = Object.keys(record);
  const dbFields: Record<string, unknown> = {};
  for (const k of keys) {
    if (k.startsWith("_")) continue;
    // One lone UTF-16 surrogate in one row makes Postgres reject the WHOLE
    // request ("invalid input syntax for type json") — meetup 317218999 lost
    // two full batches to a `.slice(0, 500)` that cut an emoji in half.
    const v = record[k];
    dbFields[k] = typeof v === "string" ? toWellFormedText(v) : v;
  }
  // Double assertion: the row has required fields a Record cannot prove
  // it carries, and the caller has already built a valid one — we are only
  // removing keys, never adding or dropping a required column.
  return dbFields as unknown as UncategorizedInsert;
}

/**
 * A cached DeepSeek answer plus what the hint added. The cached categories
 * stay first, so the row keeps the primary category it had, and `others` goes
 * once the hint supplies a real one.
 */
function mergeCachedCategory(cached: string[], recomputed: string[]): string[] {
  const all = [...new Set([...cached, ...recomputed])];
  return withOwnFree(
    all.filter((c) => c !== "others"),
    recomputed,
  );
}

function hasFee(row: { price_min?: number | null; price_max?: number | null }): boolean {
  return (row.price_min ?? 0) > 0 || (row.price_max ?? 0) > 0;
}

/** Title, start and the listing's own date text, to tell two events with one id apart. */
function describeEvent(ev: ScraperEvent): string {
  const start = fromISO(ev.start_time).setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
  const oneLine = (s: string) => truncateWellFormed(s.replace(/\s+/g, " ").trim(), 40);
  const said = ev.raw_date_text ? ` (${oneLine(ev.raw_date_text)})` : "";
  return `"${oneLine(ev.title)}" ${start}${said}`;
}

function sameTitleAndTime(a: ScraperEvent, b: ScraperEvent): boolean {
  const key = (ev: ScraperEvent) =>
    JSON.stringify([ev.title, ev.start_time, ev.end_time ?? null, ev._pendingOccurrences ?? []]);
  return key(a) === key(b);
}

/**
 * The first event of each `source_id`: Postgres rejects a request that writes
 * one row twice ("ON CONFLICT DO UPDATE command cannot affect a row a second
 * time"), and an API can return an event again on a later page.
 *
 * Every drop is logged. One whose title or time differs from the kept event is
 * no repeat but a listed event the site does not get, so it goes to the digest
 * (#451). An identical one does not: meetup's paging repeats some almost daily.
 */
function keepFirstPerSourceId(events: ScraperEvent[], source: string): ScraperEvent[] {
  const kept = new Map<string, ScraperEvent>();
  for (const ev of events) {
    const first = kept.get(ev.source_id);
    if (!first) {
      kept.set(ev.source_id, ev);
      continue;
    }
    const dropped = describeEvent(ev);
    const drop = `${ev.source_id} kept ${describeEvent(first)}, dropped ${dropped}`;
    console.warn(`[${source}] source_id repeated in one batch: ${drop}`);
    if (sameTitleAndTime(first, ev)) continue;
    // One warning per dropped event: a joined list was cut after the second
    // name, and the digest counts the days in a row per warning.
    recordStructureWarning({
      source,
      selector: `${ev.source_id} dropped ${dropped}`,
      detail:
        "a listed event was not written: an earlier event of this run with another title or " +
        "time has the same source_id",
      sample: drop,
      kind: "unwritten",
    });
  }
  return [...kept.values()];
}

/**
 * `afterWrite` gets the events whose rows were written, so a caller's
 * follow-up writes (`persistPendingOccurrences`) also run for the groups that
 * committed before a later group failed. An event dropped for a repeated
 * `source_id` is not among them: its sessions would replace the kept event's.
 */
export async function upsertEvents(
  events: ScraperEvent[],
  { afterWrite }: { afterWrite?: (written: ScraperEvent[]) => Promise<void> } = {},
): Promise<{ created: number; updated: number }> {
  if (events.length === 0) return { created: 0, updated: 0 };

  const source = events[0].source;

  const dedupedEvents = keepFirstPerSourceId(events, source);

  const dedupedIds = dedupedEvents.map((e) => e.source_id);
  // #60 — the ticket-state columns ride along on this EXISTING batched read
  // (no extra round trip) because they feed the same no-clobber fallback as
  // `image_url` below: a scrape that observes no detail this run must keep the
  // stored release time rather than blank it. Behind the column flag because
  // naming a column the deployed schema lacks fails the WHOLE request and
  // loses the batch (verified in production 2026-08-11 for price_asked_at).
  //
  // The two branches each pass a LITERAL to `.select()` on purpose: postgrest-js
  // parses the column list in the type layer, so handing it a `string` variable
  // collapses the row type to `ParserError` and every field access fails to
  // compile. A ternary inside the call has the same problem.
  const readStoredRows = (ids: string[]) => {
    const base = supabase.from("events");
    const query = onSaleColumnEnabled()
      ? base.select(
          "id, source_id, image_url, review_status, is_free, price_min, price_max, currency, on_sale_at, is_sold_out, is_sold_out_known",
        )
      : base.select(
          "id, source_id, image_url, review_status, is_free, price_min, price_max, currency",
        );
    return query.eq("source", source).in("source_id", ids);
  };
  // #89 — this read is what the no-clobber fallback below falls back TO. Its
  // error used to be dropped, so a failed read wrote the scrape's nulls over
  // every stored image_url / on_sale_at / sold-out state and counted every row
  // as created (esplanade 2026-12-07: 964 found, 964 created, 0 updated, though
  // the batch held rows the previous run had updated). Lose the batch loudly.
  const chunks = await inChunks(dedupedIds, ID_CHUNK, async (chunk) => {
    const { data, error } = await readStoredRows(chunk);
    if (error) {
      throw new UpsertEventsError(
        `upsertEvents failed reading stored rows: ${error.message}`,
        events.length,
      );
    }
    return data ?? [];
  });

  const existingMap = new Map(
    chunks.flat().map((e) => [
      e.source_id as string,
      e as {
        id: string;
        image_url: string | null;
        review_status: string | null;
        is_free: boolean;
        price_min: number | null;
        price_max: number | null;
        currency: string;
        on_sale_at?: string | null;
        is_sold_out?: boolean;
        is_sold_out_known?: boolean;
      },
    ]),
  );

  // Issue #5 — load DB-aware category keywords once per batch. categorize()
  // uses these as Step 0; if at least one DB rule fires, it skips the
  // hardcoded keyword block. This is what makes runCategoryFix's DeepSeek
  // corrections survive the 6-hourly recompute (closes issue #7 — recompute
  // output now matches DeepSeek's correction instead of clobbering it).
  // A failed read is recorded for the digest (#253) and costs no batch: the
  // events are categorised by the built-in keywords alone.
  const learnedRules = await loadCategoryKeywords().catch(() => []);

  // Collected across the whole batch so the `last_used_at` stamp costs one
  // request per upsert, not one per event. categorizeEvent stays pure and only
  // reports which anchors fired.
  const firedKeywords = new Set<string>();

  // Rows whose bare title is suspicious but whose hint is not. The cache pass
  // below reads suspicious rows only, so without this set a cached answer for
  // such a row went unread and the hint's recompute overwrote it.
  const hintLifted = new Set<string>();

  // Preserve image_url from DB if the incoming event has null
  // Strip transient scraper fields and ensure is_recurring has a value before sending to Supabase
  // Recalculate category and is_free using latest logic with full price context
  const toUpsert = dedupedEvents.map((ev) => {
    const insert = toEventInsert(ev);
    const stored = existingMap.get(ev.source_id);
    // #346 — a listing card whose detail page was not read is no observation
    // of the fee, so it does not clear one an earlier run read: the same
    // no-clobber shape as image_url and on_sale_at below. The stored fee then
    // sets is_free and the category like a fee read this run. A stored "free"
    // holds too, for a card that says nothing about the price (#441).
    if (ev._feeUnread && stored) {
      if (hasFee(stored)) {
        insert.price_min = stored.price_min;
        insert.price_max = stored.price_max;
        insert.currency = stored.currency;
      } else {
        insert.is_free ||= stored.is_free;
      }
    }
    // Correct is_free: if event has prices > 0, it's not free
    const isFree = hasFee(insert) ? false : insert.is_free;
    // A free row states that it has no fee. Without the keys, its key-set
    // request leaves a fee an earlier run stored, and the event card shows
    // that fee whenever price_min > 0.
    const freePrices = isFree && {
      price_min: insert.price_min ?? null,
      price_max: insert.price_max ?? null,
    };
    // Recalculate category with correct is_free, price info, DB rules and the
    // source's own label (#86). `toEventInsert` stripped the label, so read it
    // from the scraper event.
    const categorize = (title: string) =>
      categorizeEvent({
        title,
        description: insert.description,
        source,
        isFree,
        priceMin: insert.price_min,
        priceMax: insert.price_max,
        learnedRules,
      });
    const hint = ev._categoryHint?.trim();
    const { categories: category, fired } = categorize(
      hint ? `${hint} ${insert.title}` : insert.title,
    );
    for (const keyword of fired) firedKeywords.add(keyword);
    if (
      hint &&
      !isSuspiciousCategory(category, source) &&
      isSuspiciousCategory(categorize(insert.title).categories, source)
    ) {
      hintLifted.add(ev.source_id);
    }
    // I4 — derive a structured SchedulePattern from the cadence prose so
    // the consumer side ('Every Tuesday 8pm' badges, JSON-LD eventSchedule)
    // has a canonical signal that survives DeepSeek single-shot backstops.
    // Honours an explicit `schedule_pattern` set by the scraper (no-clobber)
    // and falls back to null when nothing can be recognised.
    const schedulePattern = deriveSchedulePattern(insert);
    const row = {
      ...insert,
      ...freePrices,
      is_free: isFree,
      category,
      is_recurring: insert.is_recurring ?? false,
      schedule_pattern: schedulePattern,
      // events.currency is NOT NULL DEFAULT 'SGD'. Some scrapers (gbtb /
      // sportshub / natgallery / mandai detail-page price extractors) set
      // price_min/max but leave currency unset; explicit null defeats the
      // column default and fails the constraint. Fall back to SGD.
      // Only on a row that carries a price: a price and its currency are one
      // observation, and a row without price keys keeps the stored price
      // (#186), so it keeps the stored currency too. eventbrite's failed price
      // request turned a stored US$50 into S$50 (#289). A new row without the
      // key gets the column default.
      ...(("price_min" in insert ||
        "price_max" in insert ||
        "currency" in insert ||
        freePrices) && {
        currency: insert.currency ?? "SGD",
      }),
      // Same failure as currency, reached through the batch's SHAPE before
      // the upsert went out one request per key set (#186, below): the column
      // list was the union of every row's keys, and a row missing one was
      // written as NULL. The no-clobber fallback below adds both columns only
      // to rows whose stored state is known, so one such row beside a new row
      // nulled them — eventbrite lost its whole batch on 2026-12-02. Every row
      // carries both, which also keeps them in one request; false is the
      // column default, and a known stored state still wins through the
      // fallback. Behind the flag: a pre-migration schema has no
      // is_sold_out_known column.
      ...(onSaleColumnEnabled() && {
        is_sold_out: insert.is_sold_out ?? false,
        is_sold_out_known: insert.is_sold_out_known ?? false,
      }),
      source_url: tagAffiliateUrl(insert.source_url ?? null, source),
      ticket_url: tagAffiliateUrl(insert.ticket_url ?? null, source),
    };
    const patch: Record<string, unknown> = {};
    if (stored && !row.image_url && stored.image_url) {
      patch.image_url = stored.image_url;
    }
    // #272 — sistic and onepa send `review_status: null` on every row. A null
    // is no verdict: it clears a flag an earlier run's autofix left, never the
    // operator's `confirmed`. A verdict this run (auto_resolved, needs_review)
    // still replaces it.
    if (
      "review_status" in row &&
      row.review_status == null &&
      stored?.review_status === "confirmed"
    ) {
      patch.review_status = stored.review_status;
    }
    // #60 — same no-clobber shape as image_url above, for the same reason: a
    // detail fetch can fail (403 / timeout / MAX_DETAIL_FETCHES cutoff), and
    // the scraper then sends null. Writing that through would oscillate a real
    // release time to null and back on alternating runs, so an ABSENT value
    // falls back to what is stored. A fresh observation still wins outright —
    // the fallback is for absence, not disagreement, or a sold-out concert
    // could never come back on sale.
    if (stored && onSaleColumnEnabled()) {
      if (row.on_sale_at == null && stored.on_sale_at != null) {
        patch.on_sale_at = stored.on_sale_at;
      }
      // is_sold_out is `not null`, so "no observation" cannot be expressed as
      // null — `is_sold_out_known` is what distinguishes it, which is exactly
      // why that column exists. A row that read the signal and found nothing
      // (`_soldOutObserved`, #404) is an observation, not an absence.
      if (!row.is_sold_out_known && stored.is_sold_out_known && !ev._soldOutObserved) {
        patch.is_sold_out = stored.is_sold_out;
        patch.is_sold_out_known = true;
      }
    }
    return Object.keys(patch).length > 0 ? { ...row, ...patch } : row;
  });

  // PR 6b of inline-autofix-removal: single-occurrence backstop for
  // is_recurring events whose scraper's parseOccurrenceText failed to
  // materialise any occurrences. applyOccurrenceAutoFix mutates
  // ev._pendingOccurrences in place; the scraper's existing post-loop
  // (which iterates _pendingOccurrences and calls upsertOccurrences)
  // then sees the mutation. Replaces the deleted 05:30 SGT
  // runOccurrenceGenerationCron.
  // Bounded parallelism (DEEPSEEK_CONCURRENCY): each event's backstop is
  // independent, and a `for await` here meant one 5-minute DeepSeek timeout
  // stalled every remaining recurring event in the batch. The throttle in
  // deepseek.ts still spaces request starts process-wide, so this widens
  // in-flight work without bursting past the API's RPM ceiling.
  //
  // 🚨 Not for an event that ended more than ENDED_GRACE_DAYS ago: nobody can
  // see its occurrences. The Past archive (`date=past` in getEvents) lists
  // non-recurring rows only and never reads event_occurrences. On 2026-12-07
  // the esplanade backfill of ~840 closed shows sent 17 such rows through this
  // backstop — 33k of the day's 129k tokens. The backstop writes only
  // `_pendingOccurrences`, never the parent's dates, so skipping it cannot
  // freeze a date we parsed wrong (date autofix still runs on every row).
  // Category is NOT gated the same way — see the enqueue loop below.
  const nowMs = Date.now();
  let skippedEnded = 0;
  const backstopTargets = dedupedEvents.filter((ev) => {
    if (!ev.is_recurring) return false;
    if (!ev.raw_date_text) return false;
    if (ev._pendingOccurrences?.length) return false;
    if (hasEndedPastGrace(ev, nowMs)) {
      skippedEnded++;
      return false;
    }
    return true;
  });
  if (skippedEnded > 0) {
    console.log(
      `[${source}] occurrence backstop skipped for ${skippedEnded} ended event(s) (over ${ENDED_GRACE_DAYS}d past their end; the Past archive shows no occurrences)`,
    );
  }
  await mapWithConcurrency(backstopTargets, DEEPSEEK_CONCURRENCY, async (ev) => {
    // STAB-2 (round-7): isolate the backstop. It runs BEFORE the main upsert
    // and issues Supabase reads that THROW on a transport-level failure
    // (DNS/connection), which would otherwise abort upsertEvents and drop the
    // source's ENTIRE batch (recurring + non-recurring) for that tick. A
    // failed single-occurrence backstop must never cost the whole batch.
    // (mapWithConcurrency also returns rather than throws, but keep the
    // explicit warn so the failure is visible in the scrape log.)
    try {
      await applyOccurrenceAutoFix(ev, ev.source);
    } catch (err) {
      console.warn(
        `[${ev.source}] occurrence auto-fix failed for "${ev.title?.slice(0, 60)}" (continuing): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  });

  // PR 5 of inline-autofix-removal: chain `.select(...)` so we get back
  // the upserted rows with their DB IDs. The category-fix-buffer needs
  // those IDs because `processBatch` updates events by id.
  // `review_status` is selected so we can skip cache application on
  // admin-confirmed rows — manual edits always win over a cached LLM
  // answer.
  //
  // #186 — ONE REQUEST PER KEY SET. A request writes the union of its rows'
  // keys: postgrest-js builds `columns=` from every row, and PostgREST's
  // `DO UPDATE SET` covers each of those columns, NULL where a row lacks the
  // key. So one row carrying `review_status` (a backstopped date) wrote NULL
  // over the admin's `confirmed` on every other stored row of the batch, and
  // the same went for `deepseek_response`, `on_sale_tiers`, `price_asked_at`
  // and nparks' prices. Grouped, a row writes only the columns it carries,
  // as it would upserted on its own.
  //
  // The groups are not one transaction, so a failed group does not stop the
  // rest: every group is sent, the steps below run over the rows that were
  // written, and the error is thrown last, counting what landed.
  const byKeySet = new Map<string, typeof toUpsert>();
  for (const row of toUpsert) {
    const keySet = Object.keys(row).sort().join(",");
    const group = byKeySet.get(keySet);
    if (group) group.push(row);
    else byKeySet.set(keySet, [row]);
  }
  const upsertedRows = [];
  const failures: string[] = [];
  const writtenIds = new Set<string>();
  for (const rows of byKeySet.values()) {
    const { data, error } = await supabase
      .from("events")
      .upsert(rows, { onConflict: "source,source_id" })
      .select("id, source, source_id, title, description, category, is_free, review_status");
    if (error) {
      failures.push(error.message);
      continue;
    }
    for (const row of rows) writtenIds.add(row.source_id);
    upsertedRows.push(...(data ?? []));
  }

  // Firing telemetry for the learned anchors, after the categories they produced
  // are actually committed. Best-effort inside touchCategoryKeywords — a lost
  // timestamp must never fail a scrape.
  await touchCategoryKeywords(firedKeywords);

  // Issue #5 — enqueue events whose computed category looks suspicious
  // for inline DeepSeek reclassification. The buffer auto-flushes at
  // batch=20; the orchestrator drains any residual at end of scrape via
  // flushAll().
  //
  // Before enqueueing, consult the cross-cron deepseek_category_cache
  // (see lib/deepseek/deepseek-category-cache.ts). On cache hit we apply the
  // cached categories directly via UPDATE, skip the buffer, and skip
  // the eventual DeepSeek batch. Cache application is suppressed for
  // rows the admin has manually validated (review_status='confirmed').
  //
  // Ended events ARE enqueued, unlike the occurrence backstop above: the Past
  // archive lists them and filters by category, and the 365-day answer cache
  // means a re-read of an ended row costs nothing.
  for (const row of upsertedRows) {
    const lifted = hintLifted.has(row.source_id);
    if (!lifted && !isSuspiciousCategory(row.category ?? [], row.source)) continue;
    if (row.review_status === "confirmed") continue;

    let cached = null;
    try {
      // Title enables the normalised-title fallback when this event's own
      // source_id has never been cached (eventbrite re-publishes daily with a
      // new id; onepa stamps the date into the title).
      cached = await getCachedDeepSeekCategory(row.source, row.source_id, row.title);
    } catch (err) {
      console.warn(
        `[upsert] deepseek_category_cache read failed:`,
        err instanceof Error ? err.message : String(err),
      );
    }

    if (cached && cached.categories.length > 0) {
      const { error: updateErr, status } = await supabase
        .from("events")
        .update({
          category: (lifted ? mergeCachedCategory : withOwnFree)(
            cached.categories,
            row.category ?? [],
          ),
        })
        .eq("id", row.id);
      if (updateErr) {
        const message = readErrorMessage(updateErr, status);
        console.warn(
          `[upsert] deepseek_category_cache hit applied UPDATE failed for ${row.source}/${row.source_id}: ${message}`,
        );
        recordStructureWarning({
          source: row.source,
          selector: "category cache hit events update",
          detail:
            "cached category answer not written — the event keeps its computed category until a run writes it",
          sample: message,
          kind: "database",
        });
      } else {
        recordCategoryCacheHit(row.source, cached.viaTitleKey);
      }
      // Not enqueued after a failure either (#409): the buffer would pay
      // DeepSeek for an answer the next run still finds in the cache.
      continue;
    }
    // The hint already gave it a real category: nothing to ask DeepSeek.
    if (lifted) continue;

    enqueueSuspicious({
      id: row.id,
      source_id: row.source_id,
      title: row.title,
      description: row.description,
      source: row.source,
      category: row.category ?? [],
      is_free: row.is_free ?? false,
    });
  }

  await afterWrite?.(dedupedEvents.filter((ev) => writtenIds.has(ev.source_id)));

  const created = [...writtenIds].filter((id) => !existingMap.has(id)).length;
  const updated = writtenIds.size - created;

  if (failures.length > 0) {
    const landed =
      writtenIds.size > 0 ? ` (${writtenIds.size} of ${dedupedIds.length} rows written)` : "";
    // `events.length` (what the scraper handed over), so the failed scraper_runs
    // row records the fetched count rather than 0 — see upsert-error.ts.
    throw new UpsertEventsError(
      `upsertEvents failed: ${failures.join("; ")}${landed}`,
      events.length,
      { created, updated },
    );
  }
  return { created, updated };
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
