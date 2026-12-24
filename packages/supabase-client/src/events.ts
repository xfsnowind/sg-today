import type { SupabaseClient } from "@supabase/supabase-js";
import {
  eventEndMs,
  isEventOver,
  parseDayRange,
  sgtDayOf,
  startOfSgtDay,
  type Database,
  type DateFilter,
  type Event,
  type IsoDay,
} from "@sg-today/types";
import { getCustomRange, getDateRange } from "./date-window";
import { occurrenceRow, type OccurrenceTimes } from "./occurrence-row";
import { fetchAllPages } from "./paging";
import { readClock, readPage, readToEnd, searchFilter, type EventPage } from "./query";

/**
 * One row from the recurring-events query (Query 2): an event_occurrences row
 * with its parent `events` row joined in. Typed (rather than an `any` cast, L13)
 * so tsc flags a `.select()` that drops `event(start_time)` etc. instead of
 * silently producing wrong timestamps.
 */
interface OccurrenceJoinRow extends OccurrenceTimes {
  event: Event & { start_time: string; end_time: string | null };
}

function toSGTDate(isoStr: string): string {
  return sgtDayOf(new Date(isoStr));
}

// Page size for the recurring-occurrence query (Query 2). Exhaustion is driven by
// the exact `count` (fetchAllPages, round-5 STAB-3) rather than page-fullness, so
// this no longer has to match the project's db-max-rows for CORRECTNESS — it only
// tunes round-trips. Kept at 1000 (the default max_rows) so a typical single
// window is one round-trip.
const RECURRING_OCCURRENCE_CAP = 1000;
// Unbounded-loop backstop, far above any real window (M1).
const RECURRING_MAX_PAGES = 10;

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
 * One part of a date view, for a surface that shows only its first rows (#753).
 * Together the parts hold what the view holds, with one difference: an event
 * that has sessions and is not marked recurring comes with its sessions in
 * `starting`, and once more as a row in its own part.
 *
 * - `starting`: starts inside the window, in time order, and every session in
 *   the window. A one-off row that ended is left out in the database, so that
 *   it takes no place on the page. Where the view keeps what is over, three
 *   kinds of ended rows still come: a session, a row without an end time, and
 *   one that ended at the last midnight.
 * - `running`: started before the window and still runs in it, the one that
 *   ends first in front.
 * - `over`: a one-off row that started inside the window and has ended. Empty,
 *   without a read, where the view drops what is over (all but `today`).
 */
export type ViewPart = "starting" | "running" | "over";

export interface EventFilters {
  category?: string;
  date?: DateFilter;
  /**
   * Arbitrary date-range lower bound (YYYY-MM-DD, SGT day). When either
   * `from` or `to` is set, the range takes precedence over `date`.
   * Missing `from` defaults to today (SGT).
   */
  from?: IsoDay;
  /** Arbitrary date-range upper bound (YYYY-MM-DD, SGT day, inclusive). Missing `to` = open-ended. */
  to?: IsoDay;
  search?: string;
  offset?: number;
  limit?: number;
  /**
   * Fetch the WHOLE window instead of a single `limit`-sized page: Query 1
   * (non-recurring) pages internally until the exact match count is reached,
   * so the result is complete regardless of the PostgREST db-max-rows clamp.
   * Ignored for `date: "past"` (the archive has no lower bound — a whole-
   * window walk would pull the full history) — past keeps offset/limit
   * pagination. Bounded server surfaces (SSR/SSG/feed/markdown) should NOT
   * set this: the payload is embedded in the rendered output.
   */
  fetchAll?: boolean;
  /**
   * Read one part of the view instead of all of it. Not for `date: "past"`.
   * `dbMatchCount` has the sessions on the first page only.
   */
  part?: ViewPart;
  /** False with `part: "starting"` leaves its sessions out, for a caller that has read them. */
  withSessions?: boolean;
  /**
   * Restrict to these scraper sources. /exhibitions reads only the sources
   * that can list an exhibition (#79).
   */
  source?: readonly string[];
  /** Dev-only: the time to read at instead of now (YYYY-MM-DDTHH:mm:ss, SGT). */
  mockDate?: string;
}

export async function getEvents(
  client: SupabaseClient<Database>,
  filters: EventFilters = {},
): Promise<EventPage> {
  const {
    category,
    date = "today",
    from,
    to,
    search,
    offset = 0,
    limit = 30,
    fetchAll = false,
    part,
    withSessions = true,
    source,
    mockDate,
  } = filters;

  const serverNow = readClock(mockDate);
  const nowMs = serverNow.getTime();
  const nowIso = serverNow.toISOString();
  // An end stored as today's midnight is mostly a last day without a time, so the
  // event is still on (#182). PostgREST cannot tell it from a party until 12 am:
  // the filters take both, and `eventEndMs` decides.
  const midnightIso = startOfSgtDay(serverNow).toISOString();

  // Issue #45: an arbitrary from/to range (either bound) wins over the
  // discrete `date` preset. Malformed bounds are dropped rather than parsed —
  // including shape-valid non-dates ("2026-13-01") and inverted windows
  // (from > to), which would otherwise build a self-contradictory query.
  const range = parseDayRange(from, to);
  const hasRange = !!(range.from || range.to);

  const { start, end } = hasRange
    ? getCustomRange(range, serverNow)
    : getDateRange(date, serverNow);
  const isPast = !hasRange && date === "past";

  const searchOr = searchFilter(search);
  // Why these two: see the filter near the end.
  const keepEnded = (!hasRange && date === "today") || searchOr !== null;
  if (part === "over" && !keepEnded) {
    return { data: [], dbMatchCount: 0, hasMore: false, nextOffset: offset };
  }

  // --- Query 1: non-recurring events ---
  // `select("*")` flows every `events` column including the I4 `schedule_pattern`,
  // which consumers (web UI time-line, JSON-LD emit) prefer over inferring from
  // event_occurrences. A factory because PostgREST builders are single-use and the
  // `fetchAll` walk below needs one builder per page.
  const buildQ1 = () => {
    let q1 = client
      .from("events")
      .select<string, Event>("*, venue:venues(*)", { count: "exact" })
      .eq("status", "active")
      .eq("is_recurring", false);
    if (source) q1 = q1.in("source", source);

    // Postgres keeps no order between two requests for rows that tie, so without
    // a unique last key a row at a page edge came back twice and its neighbour
    // not at all (#466).
    q1 = q1
      .order(part === "running" ? "end_time" : "start_time", { ascending: !isPast })
      .order("id");

    if (isPast) {
      // Preset ranges always carry an upper bound.
      q1 = q1.lt("start_time", end);
    } else if (!hasRange && date === "today") {
      // Include ongoing events (started before now, still running)
      q1 = q1.or(
        `and(start_time.gte.${start},start_time.lt.${end}),` +
          `and(start_time.lt.${nowIso},or(end_time.gt.${nowIso},end_time.eq.${midnightIso}))`,
      );
    } else {
      // The other presets and custom ranges alike: any event overlapping
      // [start, end). Tomorrow too: what runs now can end tonight, and a run that
      // begins tonight is on tomorrow (#761). Custom from-only ranges carry
      // getCustomRange's implicit +30d horizon, so `end` is always concrete.
      q1 = q1.lt("start_time", end).or(overlapsFrom(start));
    }

    // On top of the window's own filter, so a part never holds a row the view does not.
    if (part) {
      const notEnded = `end_time.gte.${nowIso},end_time.eq.${midnightIso}`;
      if (part === "running") {
        q1 = q1.lt("start_time", start).or(notEnded);
      } else {
        q1 = q1.gte("start_time", start);
        q1 =
          part === "over"
            ? q1.lt("end_time", nowIso).neq("end_time", midnightIso)
            : q1.or(`${notEnded},end_time.is.null`);
      }
    }

    if (category && category !== "all") {
      q1 = q1.contains("category", [category]);
    }

    if (searchOr) q1 = q1.or(searchOr);
    return q1;
  };

  // --- Query 2: recurring events via event_occurrences (skip for past filter) ---
  if (isPast) {
    // The past archive keeps offset/limit pagination even under `fetchAll`:
    // its query has no lower bound on start_time (the full history), so a
    // whole-window walk would pull every event ever scraped.
    const { rows, count, hasMore, nextOffset } = await readPage(buildQ1(), offset, limit);
    const data = rows.filter((e) => isEventOver(e, nowMs));
    // H3: the true DB total (not the filtered slice) so past-filter load-more
    // works; the slice length is a fallback only if the driver omitted the count.
    return { data, dbMatchCount: count ?? data.length, hasMore, nextOffset };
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
    if (source) q = q.in("event.source", source);
    if (category && category !== "all") {
      q = q.contains("event.category", [category]);
    }
    if (searchOr) q = q.or(searchOr, { referencedTable: "events" });
    return q;
  };

  // M1: page through ALL occurrences on the first page. A single .limit(CAP)
  // silently dropped the window's furthest days once the count exceeded the cap.
  // Later pages need only the (stable) total, so they run head-only.
  const fetchOccurrences = async (): Promise<{ rows: OccurrenceJoinRow[]; count: number }> => {
    // Nobody reads the total of a part, so its later pages do not ask for the count.
    if (part && (part !== "starting" || !isFirstPage || !withSessions)) {
      return { rows: [], count: 0 };
    }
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

  // Query 1 and the occurrence fetch run in parallel. `fetchAll` is what lets the
  // home page render the full day: Query 1 orders by raw start_time ascending, so
  // ongoing long-runners monopolise the head of the window and a single
  // fixed-size page cut off mid-morning once a day outgrew it (353 events on
  // 2026-08-01 vs the old 200-row client page).
  const [r1, occ] = await Promise.all([
    fetchAll
      ? readToEnd("[getEvents] non-recurring", buildQ1, offset)
      : readPage(buildQ1(), offset, limit),
    fetchOccurrences(),
  ]);

  const r2count = occ.count;

  // The filters above keep a row whose end is the window's first midnight. It is in
  // the window when that day is its last, and not when it ended there.
  const windowMs = new Date(start).getTime();
  const oneOffEvents = r1.rows.filter(
    (e) => new Date(e.start_time).getTime() >= windowMs || eventEndMs(e) > windowMs,
  );

  // These rows are already the fully-paginated first-page set (H4/M1); later pages
  // resolve to [] from fetchOccurrences.
  const recurringEvents = occ.rows.map((row) => occurrenceRow(row.event, row));

  // Merge: r1 (non-recurring) ids are unique, keep all. In r2 the same event.id
  // repeats with different _occurrence_date — keep ALL so each occurrence renders
  // on its own day. A recurring entry is dropped only if its id already came from
  // r1 (defensive guard against inconsistent is_recurring flags).
  const allData: Event[] = [];
  const r1Ids = new Set<string>();
  for (const e of oneOffEvents) {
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
  // Keyed off the filter, not the raw input: a query that sanitizes away to
  // nothing never reached the filter, so it must not widen the result set.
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
  // from the rendered array (`countRenderedEvents` in apps/web/lib/events/classify),
  // and nothing user-facing should read this field. What it is still good for:
  // a stable "how many rows matched" for diagnostics, and the legacy
  // `initialEvents.length < initialCount` seed for the load-more gate.
  // Pagination must NOT be driven by it either (see hasMore below).
  const total = (r1.count ?? r1.rows.length) + r2count;

  // M4: pagination is driven ONLY by Query 1 — recurring occurrences are fetched
  // in full on the first page and return [] afterwards. Default mode: "there is
  // another page" is exactly "Query 1 filled its page", NOT `events.length < total`
  // (the over-counted total kept a "Load more" that only fetched empty pages).
  // fetchAll mode: the window is complete unless the safety cap truncated the walk,
  // in which case the caller resumes from nextOffset.
  return { data: filtered, dbMatchCount: total, hasMore: r1.hasMore, nextOffset: r1.nextOffset };
}
