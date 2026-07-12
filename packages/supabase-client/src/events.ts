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

  switch (filter) {
    case "today": {
      const e = new Date(sod);
      e.setDate(e.getDate() + 1);
      return { start: sod.toISOString(), end: e.toISOString() };
    }
    case "tomorrow": {
      const s = new Date(sod);
      s.setDate(s.getDate() + 1);
      const e = new Date(s);
      e.setDate(e.getDate() + 1);
      return { start: s.toISOString(), end: e.toISOString() };
    }
    case "weekend": {
      const dow = sgtDow;
      if (dow === 0) {
        // Sunday: show today only (Sunday → Monday)
        const e = new Date(sod);
        e.setDate(e.getDate() + 1);
        return { start: sod.toISOString(), end: e.toISOString() };
      }
      if (dow === 6) {
        // Saturday: show Sat-Sun (Saturday → Monday)
        const monday = new Date(sod);
        monday.setDate(monday.getDate() + 2);
        return { start: sod.toISOString(), end: monday.toISOString() };
      }
      // Weekday: show this coming Sat-Sun
      const daysToSat = 6 - dow;
      const saturday = new Date(sod);
      saturday.setDate(saturday.getDate() + daysToSat);
      const monday = new Date(saturday);
      monday.setDate(monday.getDate() + 2);
      return { start: saturday.toISOString(), end: monday.toISOString() };
    }
    case "week": {
      // This week: this Monday → next Monday (Mon-Sun calendar week)
      const dow = sgtDow;
      const daysSinceMon = (dow - 1 + 7) % 7; // 0 for Mon, 6 for Sun
      const thisMon = new Date(sod);
      thisMon.setDate(thisMon.getDate() - daysSinceMon);
      const nextMon = new Date(thisMon);
      nextMon.setDate(nextMon.getDate() + 7);
      return { start: thisMon.toISOString(), end: nextMon.toISOString() };
    }
    case "next-week": {
      // Next week: next Monday → Monday after (Mon-Sun calendar week)
      const dow = sgtDow;
      const daysSinceMon = (dow - 1 + 7) % 7;
      const thisMon = new Date(sod);
      thisMon.setDate(thisMon.getDate() - daysSinceMon);
      const nextMon = new Date(thisMon);
      nextMon.setDate(nextMon.getDate() + 7);
      const nextMonEnd = new Date(nextMon);
      nextMonEnd.setDate(nextMonEnd.getDate() + 7);
      return { start: nextMon.toISOString(), end: nextMonEnd.toISOString() };
    }
    case "past": {
      const pastEnd = new Date(sod);
      const pastStart = new Date(sod);
      pastStart.setDate(pastStart.getDate() - 30);
      return { start: pastStart.toISOString(), end: pastEnd.toISOString() };
    }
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
): Promise<{ data: Event[]; count: number; hasMore: boolean }> {
  const { category, date = "today", from, to, search, offset = 0, limit = 30, mockDate } = filters;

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

  // --- Query 1: non-recurring events (existing logic + is_recurring filter) ---
  // `select("*")` flows every column on `events` including the I4 column
  // `schedule_pattern` — consumers (web UI time-line, JSON-LD emit) read
  // it preferentially over inferring from event_occurrences.
  let q1 = client
    .from("events")
    .select("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .eq("is_recurring", false)
    .order("start_time", { ascending: !isPast })
    .range(offset, offset + limit - 1);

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

  const safeSearch = search ? sanitizeSearch(search) : "";
  if (safeSearch) {
    q1 = q1.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
  }

  // --- Query 2: recurring events via event_occurrences (skip for past filter) ---
  if (isPast) {
    const r1 = await q1;
    if (r1.error) throw r1.error;

    let filtered = (r1.data ?? []) as Event[];
    const pastHasMore = (r1.data?.length ?? 0) >= limit;
    filtered = filtered.filter((e) => isEventOver(e, nowMs));
    // H3: true DB total (not the filtered page slice) so past-filter load-more
    // works too. r1 has count:"exact"; fall back to the slice length only if
    // the driver omitted it.
    return { data: filtered, count: r1.count ?? filtered.length, hasMore: pastHasMore };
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

  // Run Query 1 and the occurrence fetch in parallel.
  const [r1, occ] = await Promise.all([q1, fetchOccurrences()]);
  if (r1.error) throw r1.error;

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
  for (const e of (r1.data ?? []) as Event[]) {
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
  // count), not this page's filtered.length. The home load-more gate is
  // `events.length < totalCount`; returning filtered.length made it always
  // false so pagination never triggered. Both counts are DB totals independent
  // of offset, so the value is stable across pages. It is a mild OVER-count
  // relative to what renders (display-time isEventOver filtering + r1/r2 dedup
  // are not reflected), which at worst keeps the button for one extra page —
  // acceptable versus never showing it. A fully exact total would need q2
  // per-day pagination (tracked as the H5/M1 follow-up).
  const total = (r1.count ?? 0) + r2count;

  // M4: pagination is driven ONLY by Query 1 (non-recurring) — recurring
  // occurrences are fetched in full on the first page and return [] on every
  // later page. So "there is another page" is exactly "Query 1 filled its
  // page", NOT `events.length < total`: `total` is a DB count that ignores the
  // display-time isEventOver filter and r1/r2 dedup, so it can stay above
  // events.length forever and keep a "Load more" button that only fetches empty
  // pages. Expose page-fullness instead so the UI stops at the true end.
  const hasMore = (r1.data?.length ?? 0) >= limit;

  return { data: filtered, count: total, hasMore };
}
