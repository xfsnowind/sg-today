import {
  eventEndMs,
  isEventOver,
  parseDayRange,
  sgtDayOf,
  type DateFilter,
  type Event,
  type IsoDay,
} from "@sg-today/types";
import { getCustomRange, getDateRange } from "./date-window";
import { startMs } from "./occurrence-row";
import { searchFilter } from "./query";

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
   * Read the WHOLE window instead of one page of `limit` rows, whatever
   * PostgREST clamps a response at. A page has what began first in front, so
   * the events that run for months left no room for this afternoon. Ignored
   * for `date: "past"`. A server surface (SSR/SSG/feed/markdown) should NOT set
   * this: the rows are embedded in its output.
   */
  fetchAll?: boolean;
  /**
   * Read one part of the view instead of all of it. Ignored for `date: "past"`.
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

/**
 * The one-off events of a view, between two instants, `end` excluded.
 *
 * - `archive`: started before `end`, however long ago, the latest in front.
 * - `today`: starts today, or is on at this moment.
 * - `span`: is on at any time of the window. Tomorrow too: what runs now can end
 *   tonight, and a run that begins tonight is on tomorrow (#761).
 */
export type ViewWindow =
  | { kind: "archive"; start: null; end: string; part: null }
  | { kind: "today" | "span"; start: string; end: string; part: ViewPart | null };

/**
 * What a view reads, and what it drops of that. An event has either one time,
 * in `events` (a one-off), or sessions in `event_occurrences`, so there are two
 * reads: Query 1 and Query 2 in docs/web-architecture.md.
 */
export interface ReadPlan {
  now: Date;
  window: ViewWindow;
  /** The one-off events: a page of `limit`, all from `offset` on, or no read. */
  oneOffs: "page" | "toEnd" | "none";
  offset: number;
  limit: number;
  /** The sessions of these SGT days, `before` excluded, or their number. Null: no read. */
  sessions: { read: "rows" | "count"; from: IsoDay; before: IsoDay } | null;
  /** What becomes of a row that is over. `only`: the others are dropped. */
  ended: "keep" | "drop" | "only";
  category: string | null;
  source: readonly string[] | null;
  /** The filter of `searchFilter`. */
  search: string | null;
}

export function planEventRead(filters: EventFilters, now: Date): ReadPlan {
  const {
    category,
    date = "today",
    offset = 0,
    limit = 30,
    fetchAll = false,
    part = null,
    withSessions = true,
    source = null,
  } = filters;
  const common = {
    now,
    offset,
    limit,
    category: category && category !== "all" ? category : null,
    source,
    search: searchFilter(filters.search),
  };

  const range = parseDayRange(filters.from, filters.to);
  const preset = range.from || range.to ? null : date;

  if (preset === "past") {
    return {
      ...common,
      window: { kind: "archive", start: null, end: getDateRange("past", now).end, part: null },
      // Also under `fetchAll`: to the end would be every event ever scraped.
      oneOffs: "page",
      sessions: null,
      ended: "only",
    };
  }

  const { start, end } = preset === null ? getCustomRange(range, now) : getDateRange(preset, now);

  // Two views keep what is over. Today, because the page dims its morning and
  // afternoon with an "Ended" badge, so that they stay visible all day. A search,
  // because it looks up a named thing: an event that ended an hour ago is the
  // answer to "where is my event", greyed. A search with nothing left to search
  // for (`search` null) filters nothing, so it keeps nothing either.
  const ended = preset === "today" || common.search !== null ? "keep" : "drop";

  // All sessions come with the first page (H4): the read of them has no offset,
  // so a later page would list them again. It asks for their number instead, to
  // keep `dbMatchCount` the same, except for a part, whose number nobody reads.
  const firstPage = offset === 0;
  const readsSessions = part === null || (part === "starting" && firstPage && withSessions);

  return {
    ...common,
    window: { kind: preset === "today" ? "today" : "span", start, end, part },
    oneOffs: part === "over" && ended === "drop" ? "none" : fetchAll ? "toEnd" : "page",
    sessions: readsSessions
      ? {
          read: firstPage ? "rows" : "count",
          from: sgtDayOf(new Date(start)),
          before: sgtDayOf(new Date(end)),
        }
      : null,
    ended,
  };
}

/** The rows the view shows, of those its plan read: what the database could not filter. */
export function rowsToShow(plan: ReadPlan, oneOffs: Event[], sessions: Event[]): Event[] {
  const { window, ended, now } = plan;
  // The filters take a row that ends at the window's first midnight. It is in the
  // window when that day is its last, and not when it ended there (#182).
  const from = window.start === null ? -Infinity : new Date(window.start).getTime();
  const inWindow = oneOffs.filter((e) => startMs(e) >= from || eventEndMs(e) > from);
  // Every session is a row, so an id can come many times. An event that is in both
  // reads has a wrong `is_recurring`, and is listed once, as the one-off.
  const ids = new Set(inWindow.map((e) => e.id));
  const rows = [...inWindow, ...sessions.filter((e) => !ids.has(e.id))];
  if (ended === "keep") return rows;
  return rows.filter((e) => isEventOver(e, now.getTime()) === (ended === "only"));
}
