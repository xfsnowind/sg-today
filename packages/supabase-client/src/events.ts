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

// Explicit ceiling for the recurring-occurrence query (Query 2). Kept well above
// a realistic multi-week window's occurrence count; paired with count:"exact" so
// hitting it is logged rather than silently truncating (H5).
const RECURRING_OCCURRENCE_CAP = 2000;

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
): Promise<{ data: Event[]; count: number }> {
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
    filtered = filtered.filter((e) => isEventOver(e, nowMs));
    // H3: true DB total (not the filtered page slice) so past-filter load-more
    // works too. r1 has count:"exact"; fall back to the slice length only if
    // the driver omitted it.
    return { data: filtered, count: r1.count ?? filtered.length };
  }

  const startDate = toSGTDate(start);
  // Recurring occurrences belong on the FIRST page only (round-3 H4). Query 2
  // has no offset, so re-running it on every load-more re-pulled the whole
  // window's occurrences and appended them again — duplicate rows + clashing
  // React keys. Pagination is driven by Query 1 (non-recurring); on load-more
  // (offset>0) we fetch the occurrence table count-only (`head: true`) so the
  // total stays stable across pages without re-emitting any occurrence rows.
  const isFirstPage = offset === 0;
  // Ordered by date so that if the window's occurrence rows exceed the cap,
  // truncation drops the furthest days deterministically instead of random
  // ones (review F3). An explicit `.limit()` makes the previously-implicit
  // PostgREST max-rows ceiling visible in code, and `count: "exact"` lets us
  // detect and log truncation (H5) rather than silently dropping the window's
  // tail. A full fix is per-day pagination; this at least makes the ceiling
  // observable so it can't silently swallow long-runners.
  let q2 = client
    .from("event_occurrences")
    .select("date, start_time, end_time, event:events!inner(*, venue:venues(*))", {
      count: "exact",
      head: !isFirstPage,
    })
    .gte("date", startDate)
    .lt("date", toSGTDate(end))
    .eq("event.status", "active")
    .order("date", { ascending: true })
    .limit(RECURRING_OCCURRENCE_CAP);

  if (category && category !== "all") {
    q2 = q2.contains("event.category", [category]);
  }

  if (safeSearch) {
    q2 = q2.or(`title.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`, {
      referencedTable: "events",
    });
  }

  // Run both queries in parallel
  const [r1, r2] = await Promise.all([q1, q2]);
  if (r1.error) throw r1.error;
  if (r2.error) throw r2.error;

  // H5: surface truncation instead of silently dropping the window's tail. When
  // the true match count exceeds what came back, the furthest days were cut —
  // log it so the gap is diagnosable (a full fix is per-day pagination of q2).
  // Only meaningful on the first page: on load-more q2 runs head-only, so
  // r2.data is null by design and would otherwise look "truncated".
  const r2count = r2.count ?? 0;
  if (isFirstPage) {
    const r2len = (r2.data as unknown[] | null)?.length ?? 0;
    if (r2count > r2len) {
      console.warn(
        `[getEvents] recurring-occurrence query truncated: ${r2len}/${r2count} rows returned (cap ${RECURRING_OCCURRENCE_CAP}). Furthest days in the window are dropped; consider paginating q2.`,
      );
    }
  }

  // Flatten recurring results — assemble full ISO timestamps from occurrence date + time.
  // When occurrence has no time, extract the TIME portion from the parent event's timestamp
  // and combine with the occurrence DATE. This avoids showing "12:00 AM" for events that
  // actually have known times (e.g., "Every Thursday 9pm").
  //
  // For end_time, we never inherit the parent's full timestamp directly — the parent's
  // end_time is the SERIES boundary (e.g., Dec 29 for a year-long tour), not a per-session
  // end. Carrying it onto a single occurrence would defeat isEventOver and let past
  // sessions linger in upcoming-date filters.
  // PostgREST types an embedded relation as an array; the runtime shape here is
  // a single joined object (FK -> one parent), so cast through unknown.
  // Only the first page carries occurrence rows (H4) — later pages run q2
  // head-only, so ignore any rows a mock might still hand back.
  const recurringRows = isFirstPage
    ? ((r2.data as unknown as OccurrenceJoinRow[] | null) ?? [])
    : [];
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

  return { data: filtered, count: total };
}
