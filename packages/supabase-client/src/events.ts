import type { SupabaseClient } from "@supabase/supabase-js";
import type { Event, EventFilters } from "@sg-today/types";
import { isEventOver, isSGTMidnight, isShowAhead, isValidIsoDay, sgtDayOf } from "@sg-today/types";

// Issue #31: do NOT reintroduce `client.rpc("now")` to read the database clock.
// PostgREST exposes only user-defined `public` functions, not Postgres built-ins,
// so the call always 404'd, the try/catch silently fell back to `new Date()`, and
// a noisy failed request fired on every getEvents call. The client clock is fine:
// SGT date bucketing tolerates minutes of drift, and `mockDate` covers dev.

/** An event_occurrences row's times: an SGT day, and clock times when known. */
interface OccurrenceTimes {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

/**
 * One row from the recurring-events query (Query 2): an event_occurrences row
 * with its parent `events` row joined in. Typed (rather than an `any` cast, L13)
 * so tsc flags a `.select()` that drops `event(start_time)` etc. instead of
 * silently producing wrong timestamps.
 */
interface OccurrenceJoinRow extends OccurrenceTimes {
  event: Event & { start_time: string; end_time: string | null };
}

/** One row of the concert read: an `events` row with its occurrences embedded. */
type ConcertRow = Event & { event_occurrences?: OccurrenceTimes[] };

/**
 * Strip PostgREST filter-grammar metacharacters from a user search string before
 * interpolating it into `.or("title.ilike.%<search>%,...")` (L2). Left raw, a
 * value like `foo),status.eq.x` breaks out of the ilike condition and injects an
 * arbitrary filter. Commas, parens and `*` are structural in the `.or()` grammar,
 * so they are dropped; normal search words are unaffected.
 */
export function sanitizeSearch(raw: string): string {
  return raw
    .replace(/[,()*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract the SGT time portion (HH:MM:SS) from an ISO timestamp. Null when the
 * timestamp is null/invalid, or midnight — i.e. no meaningful time of day.
 */
function extractSGTTime(isoTimestamp: string | null): string | null {
  if (!isoTimestamp) return null;
  const d = new Date(isoTimestamp);
  if (isNaN(d.getTime())) return null;
  // Shift to SGT (UTC+8) so the getUTC* reads below yield SGT wall-clock parts.
  const sgtMs = d.getTime() + 8 * 60 * 60 * 1000;
  const sgt = new Date(sgtMs);
  const h = sgt.getUTCHours();
  const m = sgt.getUTCMinutes();
  const s = sgt.getUTCSeconds();
  if (h === 0 && m === 0 && s === 0) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function toSGTDate(isoStr: string): string {
  return sgtDayOf(new Date(isoStr));
}

function getDateRange(filter: string, serverNow: Date): { start: string; end: string } {
  // Explicit +08:00 on the SGT YYYY-MM-DD makes both instants independent of the
  // machine timezone (noon for the day-of-week read, avoiding local-TZ rollover).
  const sgtDateStr = sgtDayOf(serverNow);
  const sod = new Date(sgtDateStr + "T00:00:00+08:00");
  const sgtDow = new Date(sgtDateStr + "T12:00:00+08:00").getUTCDay();

  // Day arithmetic is millisecond-based on the +08:00-anchored `sod` instant
  // (STAB-1, mirroring the getCustomRange F4 fix). getEvents runs in the browser,
  // where a local `setDate()` "+N days" is 23h/25h on the browser zone's DST
  // transition days — that shifted the window bound an hour and dropped the
  // window's last SGT hour for users in DST zones. SGT has no DST, so ms math on
  // the fixed instant is exact.
  const day = (n: number) => new Date(sod.getTime() + n * DAY_MS);

  switch (filter) {
    case "today":
      return { start: sod.toISOString(), end: day(1).toISOString() };
    case "tomorrow":
      return { start: day(1).toISOString(), end: day(2).toISOString() };
    case "weekend": {
      const dow = sgtDow;
      // Sunday: show today only (Sun → Mon). Saturday: show Sat-Sun (Sat → Mon).
      if (dow === 0) return { start: sod.toISOString(), end: day(1).toISOString() };
      if (dow === 6) return { start: sod.toISOString(), end: day(2).toISOString() };
      // Weekday: show this coming Sat-Sun.
      const daysToSat = 6 - dow;
      return { start: day(daysToSat).toISOString(), end: day(daysToSat + 2).toISOString() };
    }
    case "week": {
      // Mon-Sun calendar week: this Monday → next Monday.
      const daysSinceMon = (sgtDow - 1 + 7) % 7; // 0 for Mon, 6 for Sun
      return { start: day(-daysSinceMon).toISOString(), end: day(-daysSinceMon + 7).toISOString() };
    }
    case "next-week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      return {
        start: day(-daysSinceMon + 7).toISOString(),
        end: day(-daysSinceMon + 14).toISOString(),
      };
    }
    case "past":
      return { start: day(-30).toISOString(), end: sod.toISOString() };
    default:
      return getDateRange("today", serverNow);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

const CONCERT_SELECT = "*, venue:venues(*), event_occurrences(date, start_time, end_time)";

// Page size for the recurring-occurrence query (Query 2). Exhaustion is driven by
// the exact `count` (fetchAllPages, round-5 STAB-3) rather than page-fullness, so
// this no longer has to match the project's db-max-rows for CORRECTNESS — it only
// tunes round-trips. Kept at 1000 (the default max_rows) so a typical single
// window is one round-trip.
const RECURRING_OCCURRENCE_CAP = 1000;
// Unbounded-loop backstop, far above any real window (M1).
const RECURRING_MAX_PAGES = 10;

// Page size / safety cap for the `fetchAll` walk over Query 1 (non-recurring);
// same rationale as the occurrence walk above. The cap allows 10k rows — far
// above any real ≤31-day window.
const NONRECURRING_PAGE_SIZE = 1000;
const NONRECURRING_MAX_PAGES = 10;

/**
 * Walk a paginated source until every row is collected (M1). `fetchPage` returns
 * the rows for `(offset, pageSize)` PLUS the query's exact `total` (PostgREST
 * `count:"exact"`), or `total: null` when no count is available.
 *
 * Exhaustion is driven by the exact `total` when known (round-5 STAB-3). The
 * previous `batch.length < pageSize` heuristic silently truncated whenever the
 * server clamped a page below the requested size: PostgREST caps every response
 * at the project's `db-max-rows`, so a `pageSize` above that cap made a
 * full-but-clamped page look "short" and ended the walk early with no warning.
 * Counting collected rows against `total` is robust to ANY server cap and still
 * exits in one round-trip when the window fits a page; the short-page signal is
 * only a fallback when no count is provided. `truncated: true` means it hit the
 * `maxPages` safety cap.
 */
export async function fetchAllPages<T>(
  fetchPage: (offset: number, pageSize: number) => Promise<{ rows: T[]; total: number | null }>,
  pageSize: number,
  maxPages: number,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    // Offset advances by rows ACTUALLY collected, not page*pageSize: when the
    // server clamps a page below pageSize (PostgREST max_rows), a pageSize stride
    // would skip the rows between the clamp and pageSize. rows.length keeps every
    // offset contiguous regardless of the server cap.
    const { rows: batch, total } = await fetchPage(rows.length, pageSize);
    rows.push(...batch);
    if (batch.length === 0) return { rows, truncated: false };
    if (total != null && rows.length >= total) return { rows, truncated: false };
    if (total == null && batch.length < pageSize) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/**
 * Issue #45 — arbitrary date-range bounds. `from`/`to` are SGT day strings
 * (YYYY-MM-DD); `to` is inclusive, so the upper bound is to+1d SGT midnight.
 * Missing `from` defaults to today (the home page is a "what's on" surface — an
 * "until X" range shouldn't dredge up long-finished events). Missing `to` caps at
 * from+30d, matching the picker's maxAheadDays: a truly open end let the
 * occurrence query fetch every future occurrence of every recurring event,
 * unordered, past PostgREST's max-rows cap (review F3).
 *
 * Day arithmetic is millisecond-based on the +08:00-anchored instants. SGT has no
 * DST, but getEvents runs in the browser, where a local setDate() "+1 day" is
 * 23h/25h on the browser zone's transition days — that shifted the bound an hour
 * and dropped the last selected day's occurrences (review F4).
 */
function getCustomRange(
  from: string | undefined,
  to: string | undefined,
  serverNow: Date,
): { start: string; end: string } {
  const sgtToday = sgtDayOf(serverNow);
  const start = new Date(`${from ?? sgtToday}T00:00:00+08:00`);
  const end = to
    ? new Date(new Date(`${to}T00:00:00+08:00`).getTime() + DAY_MS)
    : new Date(start.getTime() + 31 * DAY_MS);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * PostgREST OR-clause: the event's [start_time, end_time] interval overlaps a
 * window starting at `start` — end_time past the window start, or no end_time and
 * the event starts inside it. One definition shared by the preset AND custom-range
 * branches (review F15: the duplicated string was a drift trap for the next
 * null-end_time fix).
 */
function overlapsFrom(start: string): string {
  return `end_time.gte.${start},and(end_time.is.null,start_time.gte.${start})`;
}

/**
 * The row of one occurrence of a recurring event: the parent with full ISO
 * timestamps built from the occurrence's date + time.
 * A timeless occurrence borrows the TIME portion of the parent's timestamp so
 * events with known times (e.g. "Every Thursday 9pm") don't render "12:00 AM".
 *
 * end_time never inherits the parent's full timestamp: the parent's end_time is
 * the SERIES boundary (e.g. Dec 29 for a year-long tour), not a per-session end,
 * and carrying it onto one occurrence would defeat isEventOver and let past
 * sessions linger in upcoming-date filters.
 */
function occurrenceRow(event: Event, occ: OccurrenceTimes): Event {
  const parentStartTime = extractSGTTime(event.start_time);
  const parentEndTime = extractSGTTime(event.end_time);
  return {
    ...event,
    start_time: occ.start_time
      ? `${occ.date}T${occ.start_time}+08:00`
      : parentStartTime
        ? `${occ.date}T${parentStartTime}+08:00`
        : `${occ.date}T00:00:00+08:00`,
    end_time: occ.end_time
      ? `${occ.date}T${occ.end_time}+08:00`
      : parentEndTime
        ? `${occ.date}T${parentEndTime}+08:00`
        : null,
    _occurrence_date: occ.date,
    // Preserve the parent series boundaries so consumers (e.g. /exhibitions
    // dedup) can recover the campaign window after start/end are overwritten
    // above for time-bucket rendering. Purely additive.
    _parent_start_time: event.start_time,
    _parent_end_time: event.end_time ?? null,
  };
}

const startMs = (e: { start_time: string }) => new Date(e.start_time).getTime();
const byStart = (a: Event, b: Event) => startMs(a) - startMs(b);

/**
 * A performance's end when the stored one is not after its start. An end clock
 * before 08:00 is a show past midnight and moves to the next day, the scraper's
 * rule (`endsPastMidnight` in occurrence-generator.ts). Any other is no end
 * time: 08:00 SGT is UTC midnight, which sources stamp on a date-only end.
 */
function endAfterStart(e: Event): string | null {
  if (!e.end_time) return null;
  const endMs = new Date(e.end_time).getTime();
  if (endMs > startMs(e)) return e.end_time;
  const [day, clock] = e.end_time.split("T");
  if (endMs === startMs(e) || clock >= "08:00") return null;
  return `${sgtDayOf(new Date(new Date(`${day}T00:00:00+08:00`).getTime() + DAY_MS))}T${clock}`;
}

/**
 * The sources that store a run of shows without clock times as ONE row, not
 * recurring, from the first day's SGT midnight to the last day's (#461). A list,
 * because the same two midnights mean something else elsewhere: Sentosa ends a
 * party of one night at the next day's, and dates its attractions with them.
 */
const CLOCKLESS_RUN_SOURCES = ["sistic", "sportshub"];

/**
 * The longest such run, in days. A longer row is a season pass or an attraction,
 * which must not sit in the concert list every day of its season.
 */
const MAX_CLOCKLESS_RUN_DAYS = 7;

/** One timeless performance per day of a clockless run. Null for any other row. */
function clocklessRunDays(event: Event): OccurrenceTimes[] | null {
  const { source, start_time, end_time } = event;
  if (!CLOCKLESS_RUN_SOURCES.includes(source)) return null;
  if (!end_time || !isSGTMidnight(start_time) || !isSGTMidnight(end_time)) return null;
  const length = (new Date(end_time).getTime() - startMs(event)) / DAY_MS + 1;
  if (length < 2 || length > MAX_CLOCKLESS_RUN_DAYS) return null;
  return Array.from({ length }, (_, i) => ({
    date: sgtDayOf(new Date(startMs(event) + i * DAY_MS)),
    start_time: null,
    end_time: null,
  }));
}

/**
 * PostgREST filter for the clockless runs that began before today and are not
 * past their last day, the rows `clocklessRunDays` accepts. PostgREST cannot
 * test a clock time or a length, so it names each possible first day with the
 * last days that go with it, and `count` and `limit` cover exactly these rows.
 */
function clocklessRunsUnderWay(todayMs: number): string {
  const midnights = (from: number, length: number) =>
    Array.from({ length }, (_, i) => new Date(todayMs + (from + i) * DAY_MS).toISOString());
  const byFirstDay = midnights(1 - MAX_CLOCKLESS_RUN_DAYS, MAX_CLOCKLESS_RUN_DAYS - 1).map(
    (first, i) => `and(start_time.eq.${first},end_time.in.(${midnights(0, i + 1).join(",")}))`,
  );
  return (
    `and(is_recurring.eq.false,source.in.(${CLOCKLESS_RUN_SOURCES.join(",")}),` +
    `or(${byFirstDay.join(",")}))`
  );
}

/**
 * The row /concerts and the concert rail list for one `events` row (#417): a
 * one-night show as stored, a recurring concert or a clockless run at its next
 * performance, with every performance still ahead in `_upcoming_performances`
 * when there is more than one. Null once nothing is ahead. "Ahead"
 * (`isShowAhead`) reads the start alone: an end stored before its start must not
 * drop a show on its show day.
 */
function atNextPerformance(row: ConcertRow, nowMs: number): Event | null {
  const { event_occurrences: occurrences = [], ...event } = row;
  const performances = event.is_recurring ? occurrences : clocklessRunDays(event);
  if (!performances) return isShowAhead(event.start_time, nowMs) ? event : null;
  const ahead = performances
    .map((occ) => occurrenceRow(event, occ))
    .filter((e) => isShowAhead(e.start_time, nowMs))
    .sort(byStart)
    .map((e) => ({ ...e, end_time: endAfterStart(e) }));
  if (ahead.length < 2) return ahead[0] ?? null;
  return {
    ...ahead[0],
    _upcoming_performances: ahead.map(({ start_time, end_time }) => ({ start_time, end_time })),
  };
}

/** Parse a mockDate string (YYYY-MM-DDTHH:mm:ss, interpreted as SGT). */
function parseMockDate(mockDate: string | undefined): Date | null {
  if (!mockDate) return null;
  const d = new Date(mockDate + "+08:00");
  return isNaN(d.getTime()) ? null : d;
}

export async function getEvents(
  client: SupabaseClient,
  filters: EventFilters = {},
): Promise<{ data: Event[]; count: number; hasMore: boolean; nextOffset: number }> {
  const {
    category,
    date = "today",
    from,
    to,
    search,
    offset = 0,
    limit = 30,
    fetchAll = false,
    concertsOnly = false,
    orderBy,
    source,
    mockDate,
  } = filters;

  // Dev-only override of "now"; ignored in production builds.
  const mockNow = process.env.NODE_ENV !== "production" ? parseMockDate(mockDate) : null;

  const serverNow = mockNow ?? new Date();
  const nowMs = serverNow.getTime();

  // Issue #45: an arbitrary from/to range (either bound) wins over the
  // discrete `date` preset. Malformed bounds are dropped rather than parsed —
  // including shape-valid non-dates ("2026-13-01") and inverted windows
  // (from > to), which would otherwise build a self-contradictory query.
  const rangeFrom = isValidIsoDay(from) ? from : undefined;
  const rangeTo = isValidIsoDay(to) ? to : undefined;
  const rangeInverted = !!rangeFrom && !!rangeTo && rangeFrom > rangeTo;
  const hasRange = !rangeInverted && !!(rangeFrom || rangeTo);

  const { start, end } = hasRange
    ? getCustomRange(rangeFrom, rangeTo, serverNow)
    : getDateRange(date, serverNow);
  // concertsOnly is future-only, so `date: "past"` is contradictory. Left as is
  // it yields `start_time > now AND start_time < today-00:00`, an empty set.
  // `date` is a runtime UI value and this runs on an edge route where a
  // throw in a server component is a full 500 page, so NORMALISE rather than
  // throw: a contradictory filter combination is bad input, not a program bug.
  const isPast = !concertsOnly && !hasRange && date === "past";

  const safeSearch = search ? sanitizeSearch(search) : "";

  // --- Query 1: non-recurring events (under concertsOnly, all concerts) ---
  // `select("*")` flows every `events` column including the I4 `schedule_pattern`,
  // which consumers (web UI time-line, JSON-LD emit) prefer over inferring from
  // event_occurrences. A factory because PostgREST builders are single-use and the
  // `fetchAll` walk below needs one builder per page.
  const buildQ1 = () => {
    const sortCol = orderBy ?? "start_time";
    let q1 = client
      .from("events")
      .select<string, ConcertRow>(concertsOnly ? CONCERT_SELECT : "*, venue:venues(*)", {
        count: "exact",
      })
      .eq("status", "active");
    if (!concertsOnly) q1 = q1.eq("is_recurring", false);

    // Applied before every branch below, including concertsOnly's early
    // return, so no code path can silently drop it.
    if (typeof source === "string") q1 = q1.eq("source", source);
    else if (source) q1 = q1.in("source", source);

    if (sortCol === "start_time") {
      q1 = q1.order("start_time", { ascending: !isPast });
    } else {
      // nullsFirst:false keeps rows without a release time at the tail rather
      // than leading with unknowns.
      q1 = q1.order(sortCol, { ascending: false, nullsFirst: false });
    }
    // Postgres keeps no order between two requests for rows that tie, so without
    // a unique last key a row at a page edge came back twice and its neighbour
    // not at all (#466).
    q1 = q1.order("id");

    if (concertsOnly) {
      // Its own branch on purpose: every `date` branch below forces a
      // start_time window, which would re-narrow "all future concerts" back to
      // a date range and defeat the feature.
      //
      // One read for both kinds (#417). A multi-night run is stored as
      // is_recurring, and its own start_time is night one, so "future" for it
      // is an occurrence that has not started. Those are embedded as three
      // small columns: through Query 2 each night would carry the whole event
      // row again, and `limit` and `count` would not cover the runs.
      //
      // A start at today's SGT midnight is a show tonight whose time is unknown,
      // so it is still ahead (#430, `isShowAhead`), and so is a run without clock
      // times until its last day is over (#461).
      const today = sgtDayOf(serverNow);
      const midnight = new Date(`${today}T00:00:00+08:00`);
      const clock = extractSGTTime(serverNow.toISOString()) ?? "00:00:00";
      q1 = q1
        .contains("category", ["music"])
        .or(
          `and(is_recurring.eq.false,start_time.gt.${serverNow.toISOString()}),` +
            `and(is_recurring.eq.false,start_time.eq.${midnight.toISOString()}),` +
            "and(is_recurring.eq.true,event_occurrences.not.is.null)," +
            clocklessRunsUnderWay(midnight.getTime()),
        )
        .gte("event_occurrences.date", today)
        .or(`date.gt.${today},start_time.is.null,start_time.eq.00:00:00,start_time.gt.${clock}`, {
          referencedTable: "event_occurrences",
        });
      // AND, not replace. This early return skips the shared category filter
      // below, so a caller's `category` would otherwise be dropped silently.
      // Two `.contains()` calls stack: postgrest-js appends to searchParams
      // rather than setting, so both params survive and PostgREST ANDs them.
      if (category && category !== "all" && category !== "music") {
        q1 = q1.contains("category", [category]);
      }
      if (safeSearch) {
        q1 = q1.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
      }
      return q1;
    }

    if (isPast) {
      // Preset ranges always carry an upper bound.
      q1 = q1.lt("start_time", end);
    } else if (!hasRange && (date === "today" || date === "tomorrow")) {
      // Include ongoing events (started before now, still running)
      const nowIso = serverNow.toISOString();
      q1 = q1.or(
        `and(start_time.gte.${start},start_time.lt.${end}),and(start_time.lt.${nowIso},end_time.gt.${nowIso})`,
      );
    } else {
      // Multi-day windows (weekend / week / next-week presets and custom ranges
      // alike): any event overlapping [start, end). Custom from-only ranges carry
      // getCustomRange's implicit +30d horizon, so `end` is always concrete.
      q1 = q1.lt("start_time", end).or(overlapsFrom(start));
    }

    if (category && category !== "all") {
      q1 = q1.contains("category", [category]);
    }

    if (safeSearch) {
      q1 = q1.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
    }
    return q1;
  };

  // --- Query 2: recurring events via event_occurrences (skip for past filter) ---
  if (isPast) {
    // The past archive keeps offset/limit pagination even under `fetchAll`:
    // its query has no lower bound on start_time (the full history), so a
    // whole-window walk would pull every event ever scraped.
    const r1 = await buildQ1().range(offset, offset + limit - 1);
    if (r1.error) throw r1.error;

    let filtered = (r1.data ?? []) as Event[];
    const pastHasMore = (r1.data?.length ?? 0) >= limit;
    filtered = filtered.filter((e) => isEventOver(e, nowMs));
    // H3: the true DB total (not the filtered slice) so past-filter load-more
    // works; the slice length is a fallback only if the driver omitted the count.
    return {
      data: filtered,
      count: r1.count ?? filtered.length,
      hasMore: pastHasMore,
      nextOffset: offset + limit,
    };
  }

  const startDate = toSGTDate(start);
  const endDate = toSGTDate(end);
  // Recurring occurrences belong on the FIRST page only (round-3 H4). Query 2 has
  // no user offset, so re-running it per load-more re-pulled the whole window's
  // occurrences and appended them again — duplicate rows + clashing React keys.
  // Pagination is driven by Query 1; on load-more (offset>0) the occurrence table
  // is fetched count-only (`head: true`) so the total stays stable across pages
  // without re-emitting rows.
  const isFirstPage = offset === 0;

  // Fresh query per call (PostgREST builders are single-use). Ordered by date,
  // then by the unique id, so pagination is deterministic.
  const occurrenceQuery = (head: boolean) => {
    let q = client
      .from("event_occurrences")
      .select("date, start_time, end_time, event:events!inner(*, venue:venues(*))", {
        count: "exact",
        head,
      })
      .gte("date", startDate)
      .lt("date", endDate)
      .eq("event.status", "active")
      .order("date", { ascending: true })
      .order("id");
    if (typeof source === "string") q = q.eq("event.source", source);
    else if (source) q = q.in("event.source", source);
    if (category && category !== "all") {
      q = q.contains("event.category", [category]);
    }
    if (safeSearch) {
      q = q.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`, {
        referencedTable: "events",
      });
    }
    return q;
  };

  // M1: page through ALL occurrences on the first page. A single .limit(CAP)
  // silently dropped the window's furthest days once the count exceeded the cap.
  // Later pages need only the (stable) total, so they run head-only.
  const fetchOccurrences = async (): Promise<{ rows: OccurrenceJoinRow[]; count: number }> => {
    if (!isFirstPage) {
      const { count, error } = await occurrenceQuery(true);
      if (error) throw error;
      return { rows: [], count: count ?? 0 };
    }
    const { rows, truncated } = await fetchAllPages<OccurrenceJoinRow>(
      async (off, size) => {
        const { data, count, error } = await occurrenceQuery(false).range(off, off + size - 1);
        if (error) throw error;
        // count:"exact" is set on the query, so each page reports the full
        // match total independent of the range — drive exhaustion off it.
        return {
          rows: (data as unknown as OccurrenceJoinRow[] | null) ?? [],
          total: count ?? null,
        };
      },
      RECURRING_OCCURRENCE_CAP,
      RECURRING_MAX_PAGES,
    );
    if (truncated) {
      console.warn(
        `[getEvents] recurring-occurrence pagination hit the ${RECURRING_MAX_PAGES}-page safety cap ` +
          `(>${RECURRING_MAX_PAGES * RECURRING_OCCURRENCE_CAP} rows); the window tail may be incomplete.`,
      );
    }
    return { rows, count: rows.length };
  };

  // Query 1 rows for this call: one `limit`-sized page by default, or — under
  // `fetchAll` — the whole remaining window from `offset`, walked via
  // fetchAllPages (count-driven, robust to the PostgREST db-max-rows clamp like
  // the occurrence walk above). fetchAll is what lets the home page render the
  // full day: Query 1 orders by raw start_time ascending, so ongoing long-runners
  // monopolise the head of the window and a single fixed-size page cut off
  // mid-morning once a day outgrew it (353 events on 2026-08-01 vs the old
  // 200-row client page).
  const fetchQuery1 = async (): Promise<{
    rows: Event[];
    dbCount: number;
    hasMore: boolean;
    nextOffset: number;
  }> => {
    if (!fetchAll) {
      const r1 = await buildQ1().range(offset, offset + limit - 1);
      if (r1.error) throw r1.error;
      const rows = (r1.data ?? []) as Event[];
      return {
        rows,
        dbCount: r1.count ?? rows.length,
        // M4: "there is another page" is exactly "Query 1 filled its page" —
        // see the hasMore note on the return below.
        hasMore: rows.length >= limit,
        nextOffset: offset + limit,
      };
    }
    let dbCount: number | null = null;
    const { rows, truncated } = await fetchAllPages<Event>(
      async (off, size) => {
        const { data, count, error } = await buildQ1().range(offset + off, offset + off + size - 1);
        if (error) throw error;
        if (count != null) dbCount = count;
        // count:"exact" is the FULL match total, independent of the range, but
        // fetchAllPages measures rows collected since our own `offset` — so shift
        // the exhaustion target accordingly.
        return { rows: (data ?? []) as Event[], total: count != null ? count - offset : null };
      },
      NONRECURRING_PAGE_SIZE,
      NONRECURRING_MAX_PAGES,
    );
    if (truncated) {
      console.warn(
        `[getEvents] non-recurring fetchAll hit the ${NONRECURRING_MAX_PAGES}-page safety cap ` +
          `(>${NONRECURRING_MAX_PAGES * NONRECURRING_PAGE_SIZE} rows); hasMore stays true so the caller can resume from nextOffset.`,
      );
    }
    return {
      rows,
      dbCount: dbCount ?? offset + rows.length,
      hasMore: truncated,
      nextOffset: offset + rows.length,
    };
  };

  // concertsOnly is Query 1 alone. Query 2's window comes from `date`, which it
  // ignores, and its recurring rows are already in Query 1. The rows are not run
  // through isEventOver: every one is still ahead (`isShowAhead`), so none is
  // over, but an end stored before its start would make it read so.
  if (concertsOnly) {
    const { rows, dbCount, hasMore, nextOffset } = await fetchQuery1();
    const data = rows.flatMap((row) => atNextPerformance(row, nowMs) ?? []);
    // Query 1 sorted a run by the start of its series.
    if (!orderBy || orderBy === "start_time") data.sort(byStart);
    return { data, count: dbCount, hasMore, nextOffset };
  }

  // Run Query 1 and the occurrence fetch in parallel.
  const [r1, occ] = await Promise.all([fetchQuery1(), fetchOccurrences()]);

  const r2count = occ.count;

  // These rows are already the fully-paginated first-page set (H4/M1); later pages
  // resolve to [] from fetchOccurrences.
  const recurringEvents = occ.rows.map((row) => occurrenceRow(row.event, row));

  // Merge: r1 (non-recurring) ids are unique, keep all. In r2 the same event.id
  // repeats with different _occurrence_date — keep ALL so each occurrence renders
  // on its own day. A recurring entry is dropped only if its id already came from
  // r1 (defensive guard against inconsistent is_recurring flags).
  const allData: Event[] = [];
  const r1Ids = new Set<string>();
  for (const e of r1.rows) {
    r1Ids.add(e.id);
    allData.push(e);
  }
  for (const e of recurringEvents) {
    if (!r1Ids.has(e.id)) allData.push(e);
  }

  // Two carve-outs keep events whose end_time has already passed; every other
  // combination shows only what is still attendable.
  //
  // "today" — the time-section UI dims the morning / afternoon sections to 60%
  // with an "Ended" badge so they stay visible all day.
  //
  // An active SEARCH — a search is a LOOKUP for a named thing, not a browse of
  // what is on. Dropping the match is the wrong answer to "where is my event",
  // and it also split the two numbers on screen: `total` below is the pre-filter
  // DB count, so /?date=weekend&category=tech&search=ai reported "5 events" over
  // a list of 2 on 2026-09-12 — the other three were Saturday sessions that had
  // ended by the time the page was opened. The cards render greyed with an
  // "Ended" badge (EventCard's `markEnded`, threaded from home-client's
  // `search`), so the row is visibly unactionable rather than silently missing.
  // Keyed off `safeSearch`, not the raw input: a query that sanitizes away to
  // nothing never reached the filter, so it must not widen the result set.
  const keepEnded = (!hasRange && date === "today") || !!safeSearch;
  const filtered = keepEnded ? allData : allData.filter((e) => !isEventOver(e, nowMs));

  // H3: the TRUE match total (non-recurring + occurrence DB counts), not this
  // page's filtered.length — both are offset-independent DB totals, so the value
  // is stable across pages.
  //
  // 🚨 IT IS NOT A DISPLAY COUNT, and the comment here used to say the
  // over-count was "fine for the hero stat". It was not. This value omits the
  // isEventOver filter above AND the r1/r2 dedup, and measured against prod on
  // 2026-09-12 that came to `date:"week"` reporting 1,035 against 279 rendered
  // cards — five of the week's seven days were already past — plus 646/279 for
  // "weekend", 504/457 for the wholly-future "next-week", and the reported
  // 5-over-2 on weekend+tech+"ai". The web app now derives its headline number
  // from the rendered array (`countRenderedEvents` in apps/web/lib/event-utils),
  // and nothing user-facing should read this field. What it is still good for:
  // a stable "how many rows matched" for diagnostics, and the legacy
  // `initialEvents.length < initialCount` seed for the load-more gate.
  // Pagination must NOT be driven by it either (see hasMore below).
  const total = r1.dbCount + r2count;

  // M4: pagination is driven ONLY by Query 1 — recurring occurrences are fetched
  // in full on the first page and return [] afterwards. Default mode: "there is
  // another page" is exactly "Query 1 filled its page", NOT `events.length < total`
  // (the over-counted total kept a "Load more" that only fetched empty pages).
  // fetchAll mode: the window is complete unless the safety cap truncated the walk,
  // in which case the caller resumes from nextOffset.
  return { data: filtered, count: total, hasMore: r1.hasMore, nextOffset: r1.nextOffset };
}
