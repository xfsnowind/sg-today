import { useCallback, useEffect, useRef, useState } from "react";
import { getConcerts, getEvents } from "@sg-today/supabase-client";
import { trackEvent } from "@sg-today/analytics";
import type { Event } from "@sg-today/types";
import { countRenderedEvents } from "@/lib/events/classify";
import { NOTHING_LEFT_OUT, type LeftOut } from "@/lib/events/sections";
import { useHydrated } from "@/lib/url-state";
import { dateViewOf, rangeOf, type HomeFilters } from "./home-filters";
import { buildHomeQueries, mergeConcertReads, PAGE_SIZE, type HomeView } from "./home-queries";

// supabase-js (incl. auth-js / SIWE) is ~35 KB gzipped that we don't need
// before the user changes a filter. Defer the import so it doesn't sit on
// the LCP critical path — admin pages still import @/lib/supabase
// synchronously, but those routes aren't perf-critical.
async function loadSupabase() {
  const { getSupabase } = await import("@/lib/supabase");
  return getSupabase();
}

/**
 * The three reads of one view. ONE `loadSupabase()` for all of them, awaited
 * together: a separate concert read on mount would pull the deferred chunk
 * back onto the LCP path and need its own staleness guard.
 */
async function readHome(view: HomeView, offset: number) {
  const queries = buildHomeQueries(view, offset);
  const supabase = await loadSupabase();
  const [list, concerts, headliners] = await Promise.all([
    getEvents(supabase, queries.list),
    getConcerts(supabase, queries.concerts),
    getConcerts(supabase, queries.headliners),
  ]);
  return {
    list,
    concerts: mergeConcertReads(concerts.data, headliners.data),
    concertCount: concerts.dbMatchCount,
  };
}

/** What the last read brought in. */
interface HomeRows {
  events: Event[];
  /** The concert rail's own shelf (#60). */
  concerts: Event[];
  concertCount: number;
  /**
   * Whether another page exists, as getEvents reports it. Never derived by
   * comparing `events.length` to a count: the DB total sits above what renders
   * and kept a "Load more" that only fetched empty pages (M4).
   */
  hasMore: boolean;
  /** What the view has beyond the server's `events`. The browser's own read brings all of it. */
  leftOut: LeftOut;
  /** Where the read stopped, which is where the next page starts. 0 until a read of the view succeeds. */
  offset: number;
}

interface HomeEventsOptions {
  filters: HomeFilters;
  search: string;
  mockDate: string | undefined;
  /** The server's rows. */
  initial: Omit<HomeRows, "offset">;
}

/**
 * The rows behind the current view. It starts from the server's rows for a
 * fast first paint, reads fresh ones once the page is live, and reads again
 * when the view changes.
 */
export function useHomeEvents({ filters, search, mockDate, initial }: HomeEventsOptions) {
  const [rows, setRows] = useState<HomeRows>({ ...initial, offset: 0 });
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(false);

  // One id per read, so a slow earlier read cannot overwrite a newer one's
  // rows (M5). Switching date then category fires two, and whichever resolved
  // last used to win.
  const readSeq = useRef(0);

  const dateView = dateViewOf(filters.when);
  const { from, to } = rangeOf(filters.when);
  const { category } = filters;

  const read = useCallback(
    async (start: number, mode: "replace" | "append") => {
      const seq = ++readSeq.current;
      const isStale = () => seq !== readSeq.current;
      setLoading(true);
      setFetchError(false);
      try {
        const view = { dateView, from, to, category, search, mockDate };
        const { list, concerts, concertCount } = await readHome(view, start);
        if (isStale()) return;
        setRows((shown) => ({
          events: mode === "replace" ? list.data : [...shown.events, ...list.data],
          concerts,
          concertCount,
          hasMore: list.hasMore,
          leftOut: NOTHING_LEFT_OUT,
          // A whole-window read consumes a varying number of rows, so the next
          // page starts where the server says this one stopped.
          offset: list.nextOffset ?? start + PAGE_SIZE,
        }));
        if (search) {
          // What the visitor can SEE, like the headline number. The DB total
          // would claim results the page never rendered.
          trackEvent("view_search_results", {
            search_term: search,
            result_count: countRenderedEvents(list.data),
          });
        }
      } catch (err) {
        if (isStale()) return;
        console.error("Failed to fetch events:", err);
        // The rows on screen are not this view's, so its next page is its first (#523).
        if (mode === "replace") setRows((shown) => ({ ...shown, offset: 0 }));
        setFetchError(true);
        trackEvent("fetch_error", {
          source: "events",
          message: err instanceof Error ? err.message : String(err),
          date_filter: dateView,
          category,
          has_search: !!search,
        });
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [dateView, from, to, category, search, mockDate],
  );

  // `read` changes only when one of its plain values does, so picking the
  // filter that is already on reads nothing. Not while hydrating: that render
  // holds the build's default filters and the next one has the URL's, so a
  // filtered full load reads once.
  const live = useHydrated();
  useEffect(() => {
    if (live) void read(0, "replace");
  }, [live, read]);

  return {
    ...rows,
    loading,
    fetchError,
    loadMore: () => void read(rows.offset, rows.offset === 0 ? "replace" : "append"),
    retry: () => void read(0, "replace"),
  };
}
