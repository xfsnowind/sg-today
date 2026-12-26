/**
 * What `upsertEvents` writes for one batch, decided from the scraped events and
 * the rows an earlier run stored. Nothing here reads the database or the
 * environment, or writes a log line: `upsert.ts` hands those in, sends the
 * requests, and reports what the plan left out. `nowMs` decides only which events
 * are over: `parseOccurrenceText` reads the clock itself for a date without a year.
 */
import {
  categorizeEvent,
  type CategoryKeywordRule,
  isSuspiciousCategory,
} from "../category/categorize.js";
import { fromISO, SGT } from "../dates/sgt-time.js";
import { readDonation } from "../handlers/_price-base.js";
import { isDescribed } from "../handlers/eventbrite.js";
import { parseOccurrenceText } from "../occurrences/occurrence-text-parser.js";
import { tagAffiliateUrl } from "./affiliate.js";
import { type ConfirmedDrift, keepConfirmed, type StoredSchedule } from "./confirmed-row.js";
import { hasEndedPastGrace } from "./ended-grace.js";
import { oneLine, toWellFormedText } from "./well-formed-text.js";
import {
  isEventOver,
  type EventInsert,
  type ScraperEvent,
  type SchedulePattern,
} from "@sg-today/types";

/** The columns of a stored row that a write may have to keep. */
export interface StoredRow extends StoredSchedule {
  image_url: string | null;
  review_status: string | null;
  /** When the operator last confirmed the event. No scrape writes it. */
  reviewed_at: string | null;
  is_free: boolean;
  price_min: number | null;
  price_max: number | null;
  currency: string;
  on_sale_at: string | null;
  is_sold_out: boolean;
  is_sold_out_known: boolean;
}

export interface UpsertContext {
  source: string;
  /** The stored rows of the batch, by `source_id`. */
  stored: ReadonlyMap<string, StoredRow>;
  /** The learned category keywords; none when their read failed. */
  keywords: CategoryKeywordRule[];
  nowMs: number;
}

export interface UpsertPlan {
  /** The rows of each request, in the order to send them. See `groupByColumns`. */
  requests: EventInsert[][];
  /** The learned keywords that gave a row its category. */
  firedKeywords: Set<string>;
  /**
   * The `source_id`s whose bare title is suspicious but whose hint is not. The
   * answer cache is read for suspicious rows only, so without this set a cached
   * answer for such a row went unread and the hint's recompute overwrote it.
   */
  hintLifted: Set<string>;
  /** The `source_id`s whose stored sessions stay: confirmed, or not read this run (#827). */
  keepSessionsOf: Set<string>;
  /** The confirmed events for which this run read another time. */
  drifts: ConfirmedDrift[];
}

/** A row before `categorizeRow` has given it a category. */
type UncategorizedInsert = Omit<EventInsert, "category">;

/** An event left out because an earlier one of the batch has its `source_id`. */
export interface RepeatedEvent {
  source_id: string;
  /** The event that is written, and this one, as `describeEvent` names them. */
  kept: string;
  dropped: string;
  /** Both have one title, time and sessions: the listing repeats itself. */
  identical: boolean;
}

/**
 * The first event of each `source_id`: Postgres rejects a request that writes
 * one row twice ("ON CONFLICT DO UPDATE command cannot affect a row a second
 * time"), and an API can return an event again on a later page.
 */
export function keepFirstPerSourceId(events: ScraperEvent[]): {
  kept: ScraperEvent[];
  repeats: RepeatedEvent[];
} {
  const kept = new Map<string, ScraperEvent>();
  const repeats: RepeatedEvent[] = [];
  for (const ev of events) {
    const first = kept.get(ev.source_id);
    if (!first) {
      kept.set(ev.source_id, ev);
      continue;
    }
    repeats.push({
      source_id: ev.source_id,
      kept: describeEvent(first),
      dropped: describeEvent(ev),
      identical: sameTitleAndTime(first, ev),
    });
  }
  return { kept: [...kept.values()], repeats };
}

/** Title, start and the listing's own date text, to tell two events with one id apart. */
function describeEvent(ev: ScraperEvent): string {
  const start = fromISO(ev.start_time).setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
  const said = ev.raw_date_text ? ` (${oneLine(ev.raw_date_text)})` : "";
  return `"${oneLine(ev.title)}" ${start}${said}`;
}

function sameTitleAndTime(a: ScraperEvent, b: ScraperEvent): boolean {
  const key = (ev: ScraperEvent) =>
    JSON.stringify([ev.title, ev.start_time, ev.end_time ?? null, ev._pendingOccurrences ?? []]);
  return key(a) === key(b);
}

/** The plan for the events `keepFirstPerSourceId` kept: at most one per `source_id`. */
export function planUpsert(events: ScraperEvent[], context: UpsertContext): UpsertPlan {
  // Collected across the whole batch so the `last_used_at` stamp costs one
  // request per upsert, not one per event. categorizeEvent stays pure and only
  // reports which anchors fired.
  const firedKeywords = new Set<string>();
  const hintLifted = new Set<string>();
  const keepSessionsOf = new Set<string>();
  const drifts: ConfirmedDrift[] = [];
  const rows = events.map((ev) => {
    const { row: read, lifted } = planRow(ev, context, firedKeywords);
    if (lifted) hintLifted.add(ev.source_id);
    const stored = context.stored.get(ev.source_id);
    const described = stored && describedSchedule(read, stored, ev, context.nowMs);
    if (described) keepSessionsOf.add(ev.source_id);
    const row = { ...read, ...described };
    if (stored?.review_status !== "confirmed") return row;
    const sessions = described ? [] : (ev._pendingOccurrences ?? []);
    const { kept, keepsSessions, drift } = keepConfirmed(row, sessions, stored, context.nowMs);
    if (keepsSessions) keepSessionsOf.add(ev.source_id);
    if (drift) drifts.push(drift);
    return { ...row, ...kept };
  });
  return { requests: groupByColumns(rows), firedKeywords, hintLifted, keepSessionsOf, drifts };
}

/**
 * The row to write for one event: what the source sent, with the category and
 * is_free recomputed from the latest rules, and what `keepStored` keeps.
 */
function planRow(
  ev: ScraperEvent,
  context: UpsertContext,
  firedKeywords: Set<string>,
): { row: EventInsert; lifted: boolean } {
  const { source } = context;
  const stored = context.stored.get(ev.source_id);
  const scraped = toEventInsert(ev);
  const insert = withDonation(
    ev._feeUnread && stored ? { ...scraped, ...storedFee(ev, scraped, stored) } : scraped,
  );
  // Correct is_free: if event has prices > 0, it's not free
  const isFree = hasFee(insert) ? false : insert.is_free;
  // A free row states that it has no fee. Without the keys, its key-set
  // request leaves a fee an earlier run stored, and the event card shows
  // that fee whenever price_min > 0.
  const freePrices = isFree && {
    price_min: insert.price_min ?? null,
    price_max: insert.price_max ?? null,
  };
  const { category, lifted } = categorizeRow(
    ev,
    { ...insert, is_free: isFree },
    context,
    firedKeywords,
  );
  const row: EventInsert = {
    ...insert,
    ...freePrices,
    is_free: isFree,
    category,
    is_recurring: insert.is_recurring ?? false,
    // I4 — a structured SchedulePattern from the cadence prose, so the
    // consumer side ('Every Tuesday 8pm' badges, JSON-LD eventSchedule) has a
    // canonical signal that survives DeepSeek single-shot backstops.
    schedule_pattern: deriveSchedulePattern(insert),
    // events.currency is NOT NULL DEFAULT 'SGD'. Some scrapers (gbtb /
    // sportshub / natgallery / mandai detail-page price extractors) set
    // price_min/max but leave currency unset; explicit null defeats the
    // column default and fails the constraint. Fall back to SGD.
    // Only on a row that carries a price: a price and its currency are one
    // observation, and a row without price keys keeps the stored price
    // (#186), so it keeps the stored currency too. eventbrite's failed price
    // request turned a stored US$50 into S$50 (#289). A new row without the
    // key gets the column default.
    ...(("price_min" in insert || "price_max" in insert || "currency" in insert || freePrices) && {
      currency: insert.currency ?? "SGD",
    }),
    // Same failure as currency, reached through the batch's SHAPE before the
    // upsert went out one request per key set (#186, `groupByColumns`): the
    // column list was the union of every row's keys, and a row missing one was
    // written as NULL. `keepStored` adds both columns only to rows whose stored
    // state is known, so one such row beside a new row nulled them —
    // eventbrite lost its whole batch on 2026-12-02. Every row carries both,
    // which also keeps them in one request; false is the column default, and a
    // known stored state still wins through `keepStored`.
    is_sold_out: insert.is_sold_out ?? false,
    is_sold_out_known: insert.is_sold_out_known ?? false,
    source_url: tagAffiliateUrl(insert.source_url ?? null, source),
    ticket_url: tagAffiliateUrl(insert.ticket_url ?? null, source),
  };
  if (!stored) return { row, lifted };
  return { row: { ...row, ...keepStored(row, stored, ev) }, lifted };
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

function hasFee(row: { price_min?: number | null; price_max?: number | null }): boolean {
  return (row.price_min ?? 0) > 0 || (row.price_max ?? 0) > 0;
}

/** A free event that names an amount to donate asks that amount (#511), whatever its source. */
function withDonation(insert: UncategorizedInsert): UncategorizedInsert {
  if (!insert.is_free || hasFee(insert)) return insert;
  const amount = readDonation(`${insert.title}\n${insert.description ?? ""}`);
  return amount === null
    ? insert
    : { ...insert, price_min: amount, price_max: amount, currency: "SGD" };
}

/**
 * #346 — a listing card whose detail page was not read is no observation of the
 * fee, so it does not clear one an earlier run read: the same no-clobber shape
 * as `keepStored`, but applied before the row is judged, because the stored fee
 * then sets is_free and the category like a fee read this run. A stored "free"
 * holds too, for a card that says nothing about the price (#441), but not against a
 * page that names a fee nobody can read (#891).
 */
function storedFee(
  { _feeUnread }: ScraperEvent,
  insert: UncategorizedInsert,
  stored: StoredRow,
): Partial<EventInsert> {
  if (!hasFee(stored)) {
    return { is_free: insert.is_free || (_feeUnread !== "unclear" && stored.is_free) };
  }
  return {
    price_min: stored.price_min,
    price_max: stored.price_max,
    currency: stored.currency,
  };
}

/**
 * The category by the latest rules: is_free as corrected, the price, the
 * learned keywords and the source's own label (#86). `lifted` when the label
 * alone took the row out of suspicious, see `UpsertPlan.hintLifted`.
 */
function categorizeRow(
  ev: ScraperEvent,
  insert: UncategorizedInsert,
  { source, keywords }: UpsertContext,
  firedKeywords: Set<string>,
): { category: string[]; lifted: boolean } {
  const categorize = (title: string) =>
    categorizeEvent({
      title,
      description: insert.description,
      source,
      isFree: insert.is_free,
      priceMin: insert.price_min,
      priceMax: insert.price_max,
      learnedRules: keywords,
    });
  // `toEventInsert` stripped the label, so read it from the scraper event.
  const hint = ev._categoryHint?.trim();
  const { categories: category, fired } = categorize(
    hint ? `${hint} ${insert.title}` : insert.title,
  );
  for (const keyword of fired) firedKeywords.add(keyword);
  const lifted =
    Boolean(hint) &&
    !isSuspiciousCategory(category, source) &&
    isSuspiciousCategory(categorize(insert.title).categories, source);
  return { category, lifted };
}

/**
 * I4 — derive a schema.org-style SchedulePattern from the scraper-provided
 * `recurrence_pattern` (the original cadence prose, e.g. "Every Wednesdays:
 * 7PM to 9PM") of an is_recurring event. A `schedule_pattern` the scraper set
 * itself is kept. Returns `null` if no cadence can be recognised — consumers
 * fall back to inferring from the flat `event_occurrences` rows.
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
 * The stored values a row keeps because this run did not observe the column.
 * A fresh observation always wins: the fallback is for absence, not
 * disagreement, or a sold-out concert could never come back on sale.
 */
function keepStored(
  row: EventInsert,
  stored: StoredRow,
  { _soldOutObserved }: ScraperEvent,
): Partial<EventInsert> {
  const kept: Partial<EventInsert> = {};
  if (!row.image_url && stored.image_url) kept.image_url = stored.image_url;
  // #60 — a detail fetch can fail (403 / timeout / MAX_DETAIL_FETCHES cutoff),
  // and the scraper then sends null. Writing that through would oscillate a
  // real release time to null and back on alternating runs.
  if (row.on_sale_at == null && stored.on_sale_at != null) kept.on_sale_at = stored.on_sale_at;
  // is_sold_out is `not null`, so "no observation" cannot be expressed as
  // null — `is_sold_out_known` is what distinguishes it, which is exactly
  // why that column exists. A row that read the signal and found nothing
  // (`_soldOutObserved`, #404) is an observation, not an absence.
  if (!row.is_sold_out_known && stored.is_sold_out_known && !_soldOutObserved) {
    kept.is_sold_out = stored.is_sold_out;
    kept.is_sold_out_known = true;
  }
  return kept;
}

/**
 * #827: the schedule that an earlier run read in the description, for a run that did not read
 * it while the listing says what it said then. Null when it is over: the row would be hidden,
 * and then purged, while the event is still listed.
 */
function describedSchedule(
  row: EventInsert,
  stored: StoredRow,
  { _descriptionUnread, source }: ScraperEvent,
  nowMs: number,
): Partial<EventInsert> | null {
  if (!_descriptionUnread || !isDescribed(stored.raw_date_text, _descriptionUnread)) return null;
  const { start_time, end_time, raw_date_text, is_recurring, recurrence_pattern } = stored;
  if (isEventOver({ start_time, end_time, source }, nowMs)) return null;
  return {
    start_time,
    end_time,
    raw_date_text,
    is_recurring,
    schedule_pattern: stored.schedule_pattern as SchedulePattern | null,
    ...("recurrence_pattern" in row && { recurrence_pattern }),
  };
}

/**
 * The most rows of one request. A statement of the database ends after 8 s
 * (`statement_timeout`) and takes its whole request with it. The largest one that
 * is known to have gone through held 964 rows (esplanade, 2026-12-07); onepa
 * writes about as many every day.
 */
const MAX_ROWS_PER_REQUEST = 500;

/**
 * #186 — ONE REQUEST PER KEY SET. A request writes the union of its rows'
 * keys: postgrest-js builds `columns=` from every row, and PostgREST's
 * `DO UPDATE SET` covers each of those columns, NULL where a row lacks the
 * key. So one row carrying `review_status` (a backstopped date) wrote NULL
 * over the admin's `confirmed` on every other stored row of the batch, and
 * the same went for `deepseek_response`, `on_sale_tiers`, `price_asked_at`
 * and nparks' prices. Grouped, a row writes only the columns it carries,
 * as it would upserted on its own.
 */
function groupByColumns(rows: EventInsert[]): EventInsert[][] {
  const byKeySet = new Map<string, EventInsert[]>();
  for (const row of rows) {
    const keySet = Object.keys(row).sort().join(",");
    const group = byKeySet.get(keySet);
    if (group) group.push(row);
    else byKeySet.set(keySet, [row]);
  }
  return [...byKeySet.values()].flatMap((group) => {
    const requests: EventInsert[][] = [];
    for (let i = 0; i < group.length; i += MAX_ROWS_PER_REQUEST) {
      requests.push(group.slice(i, i + MAX_ROWS_PER_REQUEST));
    }
    return requests;
  });
}

/**
 * The recurring events whose scraper's parseOccurrenceText failed to
 * materialise any occurrences, for DeepSeek to read. `skippedEnded` counts the
 * ones it would take, had they not ended.
 *
 * 🚨 Not an event that ended more than ENDED_GRACE_DAYS ago: nobody can
 * see its occurrences. The Past archive (`date=past` in getEvents) lists
 * non-recurring rows only and never reads event_occurrences. On 2026-12-07
 * the esplanade backfill of ~840 closed shows sent 17 such rows through this
 * backstop — 33k of the day's 129k tokens. The backstop writes only
 * `_pendingOccurrences`, never the parent's dates, so skipping it cannot
 * freeze a date we parsed wrong (date autofix still runs on every row).
 * Category is NOT gated the same way — see `routeSuspiciousCategories`.
 */
export function selectBackstopTargets(
  events: ScraperEvent[],
  nowMs: number,
): { targets: ScraperEvent[]; skippedEnded: number } {
  const missing = events.filter(
    (ev) => ev.is_recurring && ev.raw_date_text && !ev._pendingOccurrences?.length,
  );
  const targets = missing.filter((ev) => !hasEndedPastGrace(ev, nowMs));
  return { targets, skippedEnded: missing.length - targets.length };
}

/** A written row counts as created when nothing was stored under its id before the batch. */
export function countWritten(
  writtenIds: ReadonlySet<string>,
  stored: ReadonlyMap<string, StoredRow>,
): { created: number; updated: number } {
  const created = [...writtenIds].filter((id) => !stored.has(id)).length;
  return { created, updated: writtenIds.size - created };
}
