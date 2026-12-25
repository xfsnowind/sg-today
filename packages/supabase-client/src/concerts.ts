import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isSGTMidnight,
  isShowAhead,
  sgtDayOf,
  startOfSgtDay,
  type Database,
  type Event,
} from "@sg-today/types";
import { DAY_MS } from "./date-window";
import { extractSGTTime, occurrenceRow, startMs, type OccurrenceTimes } from "./occurrence-row";
import { readClock, readPage, readToEnd, searchFilter, type EventPage } from "./query";

/** Which of the upcoming concerts to read. There is no date: see `getConcerts`. */
export interface ConcertQuery {
  /** A second category the concert must have beside music. */
  category?: string;
  search?: string;
  /**
   * Restrict to one scraper source, for a second read beside one with a `limit`:
   * that one, ordered by `on_sale_at`, contained ZERO thekallang rows
   * (every headliner has a null release time, so they sort to the tail of
   * ~250), and ordering by `start_time` instead still cut 19 of 22 because
   * 100 chronological rows only reach a month out. Fetching the headliners
   * explicitly is the only way a bounded payload can guarantee them.
   */
  source?: string;
  /** Soonest show first (the default), or newest ticket release first. */
  orderBy?: "start_time" | "on_sale_at";
  offset?: number;
  limit?: number;
  /**
   * Read every concert instead of one page of `limit`. A server page puts only
   * some of them in its HTML (`prefetchConcerts`).
   */
  fetchAll?: boolean;
  /** Dev-only clock, see `readClock`. */
  mockDate?: string;
}

/** One row of the concert read: an `events` row with its occurrences embedded. */
type ConcertRow = Event & { event_occurrences?: OccurrenceTimes[] };

const CONCERT_SELECT = "*, venue:venues(*), event_occurrences(date, start_time, end_time)";

const byStart = (a: Event, b: Event) => startMs(a) - startMs(b);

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
    .sort(byStart);
  if (ahead.length < 2) return ahead[0] ?? null;
  return {
    ...ahead[0],
    _upcoming_performances: ahead.map(({ start_time, end_time }) => ({ start_time, end_time })),
  };
}

/**
 * Upcoming concerts (#60): music that is still ahead (`isShowAhead`: not
 * started, or on today at an unknown time), however far out. It takes no date
 * on purpose: the concert section is NOT bound to a day.
 *
 * A recurring concert (a multi-night run) comes back as ONE row, at its next
 * performance still ahead, with the others in `_upcoming_performances`. It
 * takes one slot of `limit` and counts once (#417). So does a run of up to a
 * week that SISTIC or Sports Hub publish without clock times: every day of it
 * counts as a performance (#461).
 *
 * NOTE: the server's `now` is the last Cloudflare build time (there is no
 * ISR, see docs/deployment-and-ops.md), so consumers MUST re-filter
 * client-side against a live clock. This read bounds the payload; it is not
 * authoritative.
 */
export async function getConcerts(
  client: SupabaseClient<Database>,
  query: ConcertQuery = {},
): Promise<EventPage> {
  const {
    category,
    search,
    source,
    orderBy = "start_time",
    offset = 0,
    limit = 30,
    fetchAll = false,
    mockDate,
  } = query;

  const now = readClock(mockDate);
  const today = sgtDayOf(now);
  const midnight = startOfSgtDay(now);
  const clock = extractSGTTime(now.toISOString()) ?? "00:00:00";
  const searchOr = searchFilter(search);

  // One read for both kinds (#417). A multi-night run is stored as is_recurring,
  // and its own start_time is night one, so "future" for it is an occurrence
  // that has not started. Those are embedded as three small columns: read from
  // event_occurrences, each night would carry the whole event row again, and
  // `limit` and `count` would not cover the runs.
  //
  // A start at today's SGT midnight is a show tonight whose time is unknown, so
  // it is still ahead (#430, `isShowAhead`), and so is a run without clock times
  // until its last day is over (#461).
  const newQuery = () => {
    let q = client
      .from("events")
      .select<string, ConcertRow>(CONCERT_SELECT, { count: "exact" })
      .eq("status", "active");
    if (source) q = q.eq("source", source);
    // nullsFirst:false keeps rows without a release time at the tail rather than
    // leading with unknowns.
    q =
      orderBy === "start_time"
        ? q.order("start_time", { ascending: true })
        : q.order(orderBy, { ascending: false, nullsFirst: false });
    q = q
      .order("id") // the unique last key a paged read needs (#466, see fetchAllPages)
      .contains("category", ["music"])
      .or(
        `and(is_recurring.eq.false,start_time.gt.${now.toISOString()}),` +
          `and(is_recurring.eq.false,start_time.eq.${midnight.toISOString()}),` +
          "and(is_recurring.eq.true,event_occurrences.not.is.null)," +
          clocklessRunsUnderWay(midnight.getTime()),
      )
      .gte("event_occurrences.date", today)
      .or(`date.gt.${today},start_time.is.null,start_time.eq.00:00:00,start_time.gt.${clock}`, {
        referencedTable: "event_occurrences",
      });
    // Two `.contains()` calls stack: postgrest-js appends to searchParams rather
    // than setting, so both params survive and PostgREST ANDs them.
    if (category && category !== "all" && category !== "music") {
      q = q.contains("category", [category]);
    }
    if (searchOr) q = q.or(searchOr);
    return q;
  };

  const { rows, count, hasMore, nextOffset } = fetchAll
    ? await readToEnd("[getConcerts]", newQuery, offset)
    : await readPage(newQuery(), offset, limit);

  // Not run through isEventOver: every row is still ahead, so none is over, but
  // an end stored before its start would make it read so.
  const data = rows.flatMap((row) => atNextPerformance(row, now.getTime()) ?? []);
  // The database sorted a run by the start of its series.
  if (orderBy === "start_time") data.sort(byStart);
  return { data, dbMatchCount: count ?? rows.length, hasMore, nextOffset };
}
