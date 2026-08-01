import type { SupabaseClient } from "@supabase/supabase-js";
import type { Event, EventFilters } from "@sg-today/types";
import { isSGTMidnight, isValidIsoDay, sgtDayOf } from "@sg-today/types";

// Issue #31: previously we called `client.rpc("now")` to read the database
// clock, but PostgREST doesn't expose Postgres built-ins like `now()` —
// only user-defined functions in the `public` schema are reachable. The
// call always 404'd, the try/catch silently fell back to `new Date()`,
// and the noisy failed request fired on every getEvents call. Just use
// the client clock; SGT date bucketing is robust to a few minutes of
// drift and `mockDate` keeps the dev override path.

/**
 * Shape of one row from the recurring-events query (Query 2): an
 * event_occurrences row with its parent `events` row joined in. Typed here so
 * the flatten step below is checked at compile time — if the `.select()` ever
 * drops `event(start_time)` etc., tsc flags it instead of silently producing
 * wrong timestamps (L13, replacing an `any` cast).
 */
interface OccurrenceJoinRow {
  date: string;
  start_time: string | null;
  end_time: string | null;
  event: Event & { start_time: string; end_time: string | null };
}

/**
 * Strip PostgREST filter-grammar metacharacters from a user search string
 * before it is interpolated into an `.or("title.ilike.%<search>%,...")` clause
 * (L2). Left raw, a value like `foo),status.eq.x` could break out of the
 * intended ilike condition and inject an arbitrary filter. Commas, parentheses,
 * and the `*` wildcard are structural in the `.or()` grammar; we drop them and
 * collapse whitespace. Normal search words are unaffected.
 */
export function sanitizeSearch(raw: string): string {
  return raw
    .replace(/[,()*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract the SGT time portion (HH:MM:SS) from an ISO timestamp.
 * Returns null if the timestamp is null/invalid or the time is midnight (no meaningful time).
 */
function extractSGTTime(isoTimestamp: string | null): string | null {
  if (!isoTimestamp) return null;
  const d = new Date(isoTimestamp);
  if (isNaN(d.getTime())) return null;
  // Convert to SGT (UTC+8) using UTC arithmetic
  const sgtMs = d.getTime() + 8 * 60 * 60 * 1000;
  const sgt = new Date(sgtMs);
  const h = sgt.getUTCHours();
  const m = sgt.getUTCMinutes();
  const s = sgt.getUTCSeconds();
  if (h === 0 && m === 0 && s === 0) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Convert an ISO timestamp to a YYYY-MM-DD date string in SGT */
function toSGTDate(isoStr: string): string {
  return sgtDayOf(new Date(isoStr));
}

function getDateRange(filter: string, serverNow: Date): { start: string; end: string } {
  // Compute SGT start-of-day as a timezone-independent UTC timestamp:
  // sgtDayOf gives the SGT YYYY-MM-DD, then we parse with explicit +08:00
  // so it works regardless of machine timezone.
  const sgtDateStr = sgtDayOf(serverNow);
  const sod = new Date(sgtDateStr + "T00:00:00+08:00");
  // SGT day-of-week: parse from sgtDateStr (YYYY-MM-DD) to avoid local TZ issues
  const sgtDow = new Date(sgtDateStr + "T12:00:00+08:00").getUTCDay();

  // Day arithmetic is millisecond-based on the +08:00-anchored `sod` instant
  // (STAB-1, mirroring the getCustomRange F4 fix). getEvents runs in the
  // browser, and a browser-local `setDate()` "+N days" is 23h/25h on the
  // browser zone's DST transition days — which shifted the window bound an hour
  // and dropped the last SGT hour of the window for users in DST-observing
  // zones. SGT has no DST, so ms math on the fixed instant is exact.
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
      // This week: this Monday → next Monday (Mon-Sun calendar week).
      const daysSinceMon = (sgtDow - 1 + 7) % 7; // 0 for Mon, 6 for Sun
      return { start: day(-daysSinceMon).toISOString(), end: day(-daysSinceMon + 7).toISOString() };
    }
    case "next-week": {
      // Next week: next Monday → Monday after (Mon-Sun calendar week).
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

// Page size for the recurring-occurrence query (Query 2). Since exhaustion is
// now driven by the exact `count` (see fetchAllPages, round-5 STAB-3) rather
// than page-fullness, this value no longer has to match the Supabase project's
// db-max-rows for correctness — it only tunes how many rows each page requests.
// Kept at 1000 (the default max_rows) so a common single-window fetch is one
// round-trip.
const RECURRING_OCCURRENCE_CAP = 1000;
// Safety cap on how many pages fetchAllPages will walk before giving up — a
// backstop against an unbounded loop, far above any real window (M1).
const RECURRING_MAX_PAGES = 10;

// Page size / safety cap for the `fetchAll` walk over Query 1 (non-recurring).
// Same rationale as the occurrence walk: exhaustion is driven by the exact
// count, so the page size only tunes round-trips (1000 = the common Supabase
// db-max-rows, one round-trip for a typical window); the page cap is a
// runaway backstop (10k rows) far above any real ≤31-day window.
const NONRECURRING_PAGE_SIZE = 1000;
const NONRECURRING_MAX_PAGES = 10;

/**
 * Walk a paginated source until every row is collected (M1). `fetchPage`
 * returns the rows for a given `(offset, pageSize)` PLUS the query's exact
 * `total` (from PostgREST `count:"exact"`), or `total: null` when no count is
 * available.
 *
 * Exhaustion is driven by the exact `total` when known (round-5 STAB-3): the
 * previous `batch.length < pageSize` heuristic silently truncated whenever the
 * server clamped a page below the requested size — PostgREST caps every
 * response at the project's `db-max-rows`, so a `pageSize` above that cap made
 * a full-but-clamped page look "short" and stopped the walk early with no
 * warning. Counting collected rows against the reported `total` is robust to
 * ANY server cap and still exits in one round-trip when the whole window fits a
 * page. Falls back to the short-page signal only when no count is provided.
 * Reports `truncated: true` only if it hits the `maxPages` safety cap.
 */
export async function fetchAllPages<T>(
  fetchPage: (offset: number, pageSize: number) => Promise<{ rows: T[]; total: number | null }>,
  pageSize: number,
  maxPages: number,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    // Offset advances by the number of rows ACTUALLY collected, not page*pageSize:
    // when the server clamps a page below pageSize (PostgREST max_rows), a
    // pageSize stride would skip the rows between the clamp and pageSize. Using
    // rows.length keeps every offset contiguous regardless of the server cap.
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
 * (YYYY-MM-DD); `to` is inclusive so the upper bound is to+1d midnight SGT.
 * Missing `from` defaults to today (the home page is a "what's on" surface —
 * an "until X" range shouldn't dredge up long-finished events); missing `to`
 * caps at from+30d, the same window the picker's maxAheadDays allows — a
 * truly open end let the occurrence query fetch every future occurrence of
 * every recurring event, unordered, past PostgREST's max-rows cap
 * (review F3).
 *
 * Day arithmetic is millisecond-based on the +08:00-anchored instants:
 * SGT has no DST, but getEvents runs in the browser, and a local setDate()
 * "+1 day" is 23h/25h on the browser zone's transition days — which shifted
 * the bound an hour and dropped the last selected day's occurrences
 * (review F4).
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
 * PostgREST OR-clause: the event's [start_time, end_time] interval overlaps
 * a window starting at `start` — end_time past the window start, or no
 * end_time and the event starts inside the window. One definition for the
 * preset AND custom-range branches (review F15: the string was duplicated
 * verbatim, a ready-made drift trap for the next null-end_time fix).
 */
function overlapsFrom(start: string): string {
  return `end_time.gte.${start},and(end_time.is.null,start_time.gte.${start})`;
}

const DEFAULT_DURATION_MS = 3 * 60 * 60 * 1000; // 3 hours

function isEventOver(e: Event, nowMs: number): boolean {
  if (e.end_time) return new Date(e.end_time).getTime() < nowMs;
  const startMs = new Date(e.start_time).getTime();
  const hasSpecificTime = !isSGTMidnight(e.start_time);
  if (hasSpecificTime) return startMs + DEFAULT_DURATION_MS < nowMs;
  return false;
}

/** Parse mockDate string (YYYY-MM-DDTHH:mm:ss treated as SGT) into a Date, or null if invalid */
function parseMockDate(mockDate: string | undefined): Date | null {
  if (!mockDate) return null;
  // Treat as SGT (UTC+8)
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
    mockDate,
  } = filters;

  // Dev-only: allow overriding current datetime via mockDate param
  const mockNow = process.env.NODE_ENV !== "production" ? parseMockDate(mockDate) : null;

  // Use mock time or server time for all time-based logic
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
  const isPast = !hasRange && date === "past";

  const safeSearch = search ? sanitizeSearch(search) : "";

  // --- Query 1: non-recurring events (existing logic + is_recurring filter) ---
  // `select("*")` flows every column on `events` including the I4 column
  // `schedule_pattern` — consumers (web UI time-line, JSON-LD emit) read
  // it preferentially over inferring from event_occurrences.
  // Built by a factory because PostgREST builders are single-use and the
  // `fetchAll` walk below issues one builder per page.
  const buildQ1 = () => {
    let q1 = client
      .from("events")
      .select("*, venue:venues(*)", { count: "exact" })
      .eq("status", "active")
      .eq("is_recurring", false)
      .order("start_time", { ascending: !isPast });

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
      // Multi-day windows — weekend / week / next-week presets and custom
      // from/to ranges alike: any event whose [start_time, end_time] interval
      // overlaps [start, end). Custom from-only ranges carry the implicit
      // +30d horizon from getCustomRange, so `end` is always concrete.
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
    // H3: true DB total (not the filtered page slice) so past-filter load-more
    // works too. r1 has count:"exact"; fall back to the slice length only if
    // the driver omitted it.
    return {
      data: filtered,
      count: r1.count ?? filtered.length,
      hasMore: pastHasMore,
      nextOffset: offset + limit,
    };
  }

  const startDate = toSGTDate(start);
  const endDate = toSGTDate(end);
  // Recurring occurrences belong on the FIRST page only (round-3 H4). Query 2
  // has no user offset, so re-running it on every load-more re-pulled the whole
  // window's occurrences and appended them again — duplicate rows + clashing
  // React keys. Pagination is driven by Query 1 (non-recurring); on load-more
  // (offset>0) we fetch the occurrence table count-only (`head: true`) so the
  // total stays stable across pages without re-emitting any occurrence rows.
  const isFirstPage = offset === 0;

  // Fresh occurrence query per call (PostgREST builders are single-use). Ordered
  // by date so pagination is deterministic; head=true returns count only.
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
      .order("date", { ascending: true });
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

  // M1: page through ALL occurrences on the first page instead of a single
  // .limit(CAP) that silently dropped the window's furthest days once the count
  // exceeded the cap. Later pages need only the (stable) total, so run head-only.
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

  // Query 1 rows for this call: a single `limit`-sized page by default, or —
  // under `fetchAll` — the whole remaining window from `offset`, walked page
  // by page via fetchAllPages (count-driven, robust to the PostgREST
  // db-max-rows clamp exactly like the occurrence walk above). fetchAll is
  // what lets the home page render the full day: Query 1 orders by raw
  // start_time ascending, so ongoing long-runners monopolise the head of the
  // window and a single fixed-size page cut off mid-morning once a day
  // outgrew it (353 events on 2026-08-01 vs the old 200-row client page).
  const fetchNonRecurring = async (): Promise<{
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
        // count:"exact" is the FULL match total independent of the range;
        // fetchAllPages measures rows collected since our own `offset`, so
        // shift the exhaustion target accordingly.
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

  // Run Query 1 and the occurrence fetch in parallel.
  const [r1, occ] = await Promise.all([fetchNonRecurring(), fetchOccurrences()]);

  const r2count = occ.count;

  // Flatten recurring results — assemble full ISO timestamps from occurrence date + time.
  // When occurrence has no time, extract the TIME portion from the parent event's timestamp
  // and combine with the occurrence DATE. This avoids showing "12:00 AM" for events that
  // actually have known times (e.g., "Every Thursday 9pm").
  //
  // For end_time, we never inherit the parent's full timestamp directly — the parent's
  // end_time is the SERIES boundary (e.g., Dec 29 for a year-long tour), not a per-session
  // end. Carrying it onto a single occurrence would defeat isEventOver and let past
  // sessions linger in upcoming-date filters.
  // Occurrence rows are already the fully-paginated first-page set (H4/M1);
  // later pages resolve to [] from fetchOccurrences.
  const recurringRows = occ.rows;
  const recurringEvents = recurringRows.map((occ) => {
    const parentStartTime = extractSGTTime(occ.event.start_time);
    const parentEndTime = extractSGTTime(occ.event.end_time);
    return {
      ...occ.event,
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
      // dedup) can recover the campaign window after we overwrite start/end
      // above for time-bucket rendering. Purely additive — existing readers
      // ignore these fields.
      _parent_start_time: occ.event.start_time,
      _parent_end_time: occ.event.end_time ?? null,
    };
  });

  // Merge result sets:
  //   r1 (non-recurring): each event.id is unique, keep all
  //   r2 (recurring occurrences): same event.id may repeat with different
  //   _occurrence_date — keep ALL of them so each occurrence renders on its
  //   own day. Only drop a recurring entry if its event.id already came from
  //   r1 (defensive guard against inconsistent is_recurring flags).
  const allData: Event[] = [];
  const r1Ids = new Set<string>();
  for (const e of r1.rows) {
    r1Ids.add(e.id);
    allData.push(e);
  }
  for (const e of recurringEvents) {
    if (!r1Ids.has(e.id)) allData.push(e);
  }

  // Apply post-filters. For the "today" filter we deliberately keep events
  // whose end_time has already passed — the time-section UI dims them to
  // 60% opacity and adds an "Ended" badge so the morning / afternoon
  // sections stay visible all day. Other filters (weekend / week /
  // next-week / custom ranges) drop past occurrences so users only see
  // what is still attendable in the future window.
  const filtered =
    !hasRange && date === "today" ? allData : allData.filter((e) => !isEventOver(e, nowMs));

  // H3: return the TRUE match total (non-recurring DB count + occurrence DB
  // count), not this page's filtered.length. Both counts are DB totals
  // independent of offset, so the value is stable across pages. It is a mild
  // OVER-count relative to what renders (display-time isEventOver filtering +
  // r1/r2 dedup are not reflected) — fine for the hero stat; pagination is
  // NOT driven by it (see hasMore below).
  const total = r1.dbCount + r2count;

  // M4: pagination is driven ONLY by Query 1 (non-recurring) — recurring
  // occurrences are fetched in full on the first page and return [] on every
  // later page. Default mode: "there is another page" is exactly "Query 1
  // filled its page", NOT `events.length < total` (the over-counted total kept
  // a "Load more" that only fetched empty pages). fetchAll mode: the window is
  // complete unless the safety page cap truncated the walk, in which case the
  // caller can resume from nextOffset.
  return { data: filtered, count: total, hasMore: r1.hasMore, nextOffset: r1.nextOffset };
}
