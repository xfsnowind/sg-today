import type { Event, EventFilters } from "@sg-today/types";
import { HEADLINER_SOURCE } from "@/lib/concert-rail-rank";
import type { DateView } from "./home-filters";

/**
 * With `fetchAll: true` getEvents walks the whole window internally, so this
 * is NOT the visible-events cap. It only sizes the pages of the "past" archive
 * (where fetchAll is ignored) and the stride for a response that omits
 * nextOffset.
 */
export const PAGE_SIZE = 200;

/**
 * Rows the concert rail needs to fill its 8 slots.
 *
 * Sized from the requirement, not picked round: `CONCERT_RAIL_MAX` is 8 and
 * `dedupConcerts` collapses a multi-night run into one card, so a little
 * headroom covers the worst realistic case (a few residencies in the window).
 *
 * It was 40, which made the mobile home page fetch 40 image-bearing rows to
 * display 8 and tripled the mobile e2e project's wall-clock (45s → 2.1m) until
 * `waitForLoadState("networkidle")` timed out. The rail is a secondary shelf;
 * it must not cost more than the page it garnishes.
 */
const CONCERT_QUERY_LIMIT = 16;

/**
 * Headliners are fetched SEPARATELY, never left to a bounded release-time page.
 *
 * `fillRailQuota` reserves 5 of the rail's 8 slots for `HEADLINER_SOURCE`, but
 * a quota cannot reserve slots for rows that were never fetched: every
 * thekallang show has `on_sale_at = null`, so an `orderBy: "on_sale_at"` read
 * sorts all 22 to the tail of ~250 and a 16-row page contained NONE of them —
 * the rail rendered 8 SISTIC recitals and zero headliners. Same defect as the
 * /concerts SSR payload, same fix. Small because the set is small (22 live).
 */
const HEADLINER_QUERY_LIMIT = 12;

/** A view as plain values, so an effect can depend on each one. */
export interface HomeView {
  dateView: DateView;
  from: string | null;
  to: string | null;
  category: string;
  search: string;
  mockDate: string | undefined;
}

/**
 * The three reads behind one view of the home page.
 *
 * Category and search narrow all three. Both apply together: until 2026-08-26
 * a search dropped the category while its chip stayed lit and `category=`
 * stayed in the URL, so a shared link did not return what it said.
 *
 * The date narrows the list only. The concert rail is a fixed shelf of what is
 * coming up, and concerts sit months out, so none of them are in a date
 * window. A search is different: it names what the visitor wants, and the rail
 * is the only place on the page a named concert can appear. Unfiltered, a
 * search for "ai" rendered three matching cards beside eight unrelated arena
 * shows, and the headliner read would put BTS into a search for "jay chou".
 */
export function buildHomeQueries(
  view: HomeView,
  offset: number,
): { list: EventFilters; concerts: EventFilters; headliners: EventFilters } {
  // "all" means no category filter; passed on, it would match nothing.
  const category = view.category === "all" ? undefined : view.category;
  const search = view.search || undefined;
  const { mockDate } = view;
  return {
    list: {
      date: view.dateView === "range" ? "today" : view.dateView,
      from: view.from ?? undefined,
      to: view.to ?? undefined,
      category,
      search,
      offset,
      limit: PAGE_SIZE,
      // Query 1 sorts by raw start_time ascending, so ongoing long-runners fill
      // the head of the window, and a fixed page cut "today" off mid-morning
      // once the day outgrew it (the 2026-08-01 Rail Corridor report). Ignored
      // by the "past" archive, which keeps offset/limit paging.
      fetchAll: true,
      mockDate,
    },
    concerts: {
      concertsOnly: true,
      orderBy: "on_sale_at",
      category,
      search,
      limit: CONCERT_QUERY_LIMIT,
      mockDate,
    },
    headliners: {
      concertsOnly: true,
      source: HEADLINER_SOURCE,
      category,
      search,
      limit: HEADLINER_QUERY_LIMIT,
      mockDate,
    },
  };
}

/** Both concert reads as one list, a headliner in both kept once. */
export function mergeConcertReads(concerts: Event[], headliners: Event[]): Event[] {
  const seen = new Set(concerts.map((e) => e.id));
  return [...concerts, ...headliners.filter((e) => !seen.has(e.id))];
}
