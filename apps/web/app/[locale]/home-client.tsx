"use client";

import { useState, useCallback, useEffect, useMemo, useRef, Suspense } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { getEvents } from "@sg-today/supabase-client";
import { trackEvent } from "@sg-today/analytics";
import { sgtDayOf } from "@sg-today/types";
import type { Event, DateFilter } from "@sg-today/types";
import { Link } from "@/i18n/navigation";
import { HeroSummary } from "@/components/hero-summary";
import { DatePills } from "@/components/date-pills";
import { DateRangePicker, parseRangeParams, type DateRange } from "@/components/date-range-picker";
import { CategoryTabs } from "@/components/category-tabs";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";
import { ExhibitionRail } from "@/components/exhibition-rail";
import { ConcertRail, CONCERT_RAIL_MAX } from "@/components/concert-rail";
import {
  dedupConcerts,
  excludeFromExhibitionRail,
  fillRailQuota,
  HEADLINER_SOURCE,
} from "@/lib/concert-rail-rank";
import { countRenderedEvents } from "@/lib/event-utils";
import { ScrollToTop } from "@/components/scroll-to-top";
import { MobileFilters } from "@/components/mobile-filters";
import { useNow } from "@/lib/render-clock";
import { useHydrated, useRenderSearchParams, useUrlState } from "@/lib/url-state";

// supabase-js (incl. auth-js / SIWE) is ~35 KB gzipped that we don't need
// before the user changes a filter. Defer the import so it doesn't sit on
// the LCP critical path — admin pages still import @/lib/supabase
// synchronously, but those routes aren't perf-critical.
async function loadSupabase() {
  const { getSupabase } = await import("@/lib/supabase");
  return getSupabase();
}

// With `fetchAll: true` getEvents walks the whole window internally, so this
// is NOT the visible-events cap — it only sizes the pages of the "past"
// archive (where fetchAll is ignored) and the stride fallback for mocked
// responses that omit nextOffset.
const PAGE_SIZE = 200;

// Enough to fill an 8-slot rail after the source quota, dedup and the
// client-side freshness filter have all taken their cut, without pulling the
// whole 200-row catalogue into the home page's payload.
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
const VALID_DATES: DateFilter[] = ["today", "tomorrow", "weekend", "week", "next-week", "past"];

const EMPTY_RANGE: DateRange = { from: null, to: null };

function deviceBreakpoint(): "mobile" | "desktop" {
  if (typeof window === "undefined") return "desktop";
  return window.innerWidth < 640 ? "mobile" : "desktop";
}

interface HomeClientProps {
  initialEvents: Event[];
  initialCount: number;
  /**
   * Server-prefetched concerts for the rail (#60). Without these the rail
   * seeded from `[]`, returned null for the whole load, and then popped in
   * when the client query resolved — the section appeared "suddenly" after the
   * loading indicator cleared and shifted everything below it. The client
   * still refetches on mount; this only removes the empty first paint.
   */
  initialConcerts?: Event[];
  initialConcertCount?: number;
  // Server's real page-fullness signal from getEvents (round-5 FE-1). Used as
  // the initial "Load more" gate instead of the discredited
  // `events.length < initialCount` formula (which over-counts and could flash a
  // wrong button before the mount refetch corrects it).
  initialHasMore?: boolean;
  initialDate?: DateFilter;
  initialCategory?: string;
  // HeroSummary is rendered inside HomeClient (not above) so its inline
  // {N events} stat tail can update live as the user changes filters.
  // Server-side initial render still emits the H1 + count + sr-only
  // citation in SSR HTML, so non-JS crawlers see the same content.
  heroVariant?: "home" | "date" | "date-category";
  heroDateLabel?: string;
  heroCategoryLabel?: string;
  lastRefreshedISO?: string | null;
}

// Per-tab guard so `sticky_filter_engaged` only fires once even if the user
// flips multiple filters while the strip is in its sticky state. Audit #141.
let stickyFilterEngagedFired = false;

function HomeClientInner({
  initialEvents,
  initialCount,
  initialConcerts = [],
  initialConcertCount = 0,
  initialHasMore,
  initialDate,
  initialCategory,
  heroVariant,
  heroDateLabel,
  heroCategoryLabel,
  lastRefreshedISO,
}: HomeClientProps) {
  // Render clock for anything derived from "now" during render — see
  // lib/render-clock.tsx (this tree is prerendered on /events/* and /).
  const renderNow = useNow();
  // HeroSummary's count is part of HomeClient state so it updates live
  // when the user changes filter (was previously a one-shot SSR render
  // outside HomeClient, which left it stuck on the initial server count).
  // SSR still emits the full H1 + count + sr-only citation so non-JS
  // crawlers and Google's first pass see the same content. The
  // <BrowseAllNav> hub grid stays outside in the page files.
  const t = useTranslations("home");
  const pathname = usePathname();
  const searchParams = useRenderSearchParams();

  const [events, setEvents] = useState<Event[]>(initialEvents);
  // The number shown by the hero stat, the active date pill, the range trigger
  // and MobileFilters. DERIVED from `events`, never reported alongside them:
  // until 2026-09-12 all four read getEvents' `count`, the pre-filter PostgREST
  // total, and on prod that evening `?date=week` announced 1,035 above 288
  // rendered cards while the reported `?date=weekend&category=tech&search=ai`
  // announced 5 above 2. A count computed from a different set than the one on
  // screen keeps finding new ways to disagree with it — see countRenderedEvents
  // for how the timed / all-day buckets are counted.
  const totalCount = useMemo(() => countRenderedEvents(events), [events]);
  // #60 — the concert rail's own data. It CANNOT come from `events`: the main
  // query is date-windowed (`date: "today"` by default) and concerts run
  // months out, so not one of them is in that result set. The exhibition rail
  // gets away with filtering `events` because exhibitions are, by definition,
  // running now.
  const [concerts, setConcerts] = useState<Event[]>(initialConcerts);
  const [concertCount, setConcertCount] = useState(initialConcertCount);
  // Measured 2026-09-03: 24 future music events satisfy BOTH the concert set
  // and `isAllDayEvent` (8 sportshub, 16 sistic — BTS, Jay Chou and Maroon 5
  // among them), because both sources are in NO_TIME_SOURCES and their listing
  // pages carry no clock time. Without this they render in two rails on one
  // screen. Recomputing the quota here rather than plumbing it out of the rail
  // keeps the rail a leaf component; both call the same pure functions.
  const exhibitionRailEvents = useMemo(() => {
    const unique = dedupConcerts(concerts);
    const shown = fillRailQuota(
      unique.filter((e) => e.source === "sportshub"),
      unique.filter((e) => e.source !== "sportshub"),
      CONCERT_RAIL_MAX,
    );
    return excludeFromExhibitionRail(events, shown);
  }, [events, concerts]);
  // M4: whether another page exists. Driven by getEvents' `hasMore` (Query 1
  // page-fullness), NEVER by comparing `events.length` to a count. The old
  // formula used the DB total, which sits ABOVE what renders and kept a "Load
  // more" that only fetched empty pages. `totalCount` above cannot be
  // substituted either — it is now DERIVED from `events`, so the comparison is
  // circular (and, with all-day rows deduped, reads below events.length).
  // FE-1: seed from the server's real hasMore when provided, falling back to the
  // legacy formula only when a page didn't pass it (kept for back-compat).
  const [hasMore, setHasMore] = useState(initialHasMore ?? initialEvents.length < initialCount);
  const [fetchError, setFetchError] = useState(false);
  const [date, setDateState] = useUrlState<DateFilter>((params) => {
    // Mutual exclusion also applies on load (review F6): when a valid range
    // rides in the URL it wins, so the preset must reset to the default —
    // otherwise a hidden ?date= survives in state and Clear re-activates it.
    const preloaded = parseRangeParams(params.get("from"), params.get("to"));
    if (preloaded.from || preloaded.to) return "today";
    if (initialDate) return initialDate;
    const d = params.get("date") as DateFilter;
    return VALID_DATES.includes(d) ? d : "today";
  });
  const [category, setCategoryState] = useUrlState(
    (params) => initialCategory ?? params.get("category") ?? "all",
  );
  // Issue #45: arbitrary from/to window. When either bound is set the range
  // wins over the discrete `date` preset (pills deselect; getEvents gives
  // the range precedence) — and picking a pill clears the range again.
  const [range, setRangeState] = useUrlState<DateRange>((params) =>
    parseRangeParams(params.get("from"), params.get("to")),
  );
  const rangeActive = !!(range.from || range.to);
  // What sibling analytics events report as date_filter (review F8): while a
  // range is active the discrete `date` state is a meaningless "today" —
  // scroll_depth / fetch_error / load_more_click must attribute to "range"
  // like filter_view does, or range engagement pollutes the Today funnel.
  const dateFilterLabel = rangeActive ? "range" : date;
  const [search, setSearchState] = useUrlState((params) => params.get("search") ?? "");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);

  // Nav now lives in the root layout (issue #30) and routes search via
  // `?search=…` instead of a callback prop. Mirror the URL into local state
  // so the existing fetch / overlay copy still reads `search` directly.
  useEffect(() => {
    const next = searchParams.get("search") ?? "";
    setSearchState((prev) => (prev === next ? prev : next));
  }, [searchParams]);

  // Dev-only: mock current datetime via ?mockDate=YYYY-MM-DDTHH:mm:ss (treated as SGT).
  // Raw params on purpose: the dev server renders per request WITH the query,
  // and the mount fetch must already carry the mocked date.
  const rawParams = useSearchParams();
  const mockDateParam =
    process.env.NODE_ENV !== "production" ? (rawParams.get("mockDate") ?? undefined) : undefined;
  const mockNow = mockDateParam ? new Date(mockDateParam + "+08:00") : undefined;
  const validMockNow = mockNow && !isNaN(mockNow.getTime()) ? mockNow : undefined;

  // Monotonic id per fetch so a slow earlier request can't overwrite a newer
  // one's results (M5): rapidly switching date→category fires two fetches with
  // no last-write-wins guard, and whichever resolves last used to win.
  const fetchSeq = useRef(0);

  // Audit #141: the sticky filter strip lives below the nav and only enters
  // its sticky state once the page is scrolled. We measure "engagement" as
  // any filter change made while the strip is actually pinned (not just
  // sitting inline at the top). An IntersectionObserver on a sentinel
  // element that lives just above the strip flips `stickyEngagedRef` —
  // when a chip mutates filters and `stickyEngagedRef.current` is true,
  // we fire `sticky_filter_engaged` once per session.
  const stickyEngagedRef = useRef(false);
  const stickySentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = stickySentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // Sentinel out of view → strip is in its sticky state.
          stickyEngagedRef.current = !entry.isIntersecting;
        }
      },
      { threshold: 0 },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  function maybeFireStickyEngaged() {
    if (stickyFilterEngagedFired) return;
    if (!stickyEngagedRef.current) return;
    stickyFilterEngagedFired = true;
    trackEvent("sticky_filter_engaged", {});
  }

  function updateURL(
    newDate: DateFilter,
    newCategory: string,
    newSearch: string,
    newRange: DateRange,
  ) {
    const params = new URLSearchParams();
    if (newDate !== "today") params.set("date", newDate);
    if (newCategory !== "all") params.set("category", newCategory);
    if (newSearch) params.set("search", newSearch);
    if (newRange.from) params.set("from", newRange.from);
    if (newRange.to) params.set("to", newRange.to);
    if (mockDateParam) params.set("mockDate", mockDateParam);
    const qs = params.toString();
    // Shallow native replaceState instead of router.replace: filter changes
    // are querystring-only (all data fetching is client-side), and two
    // overlapping router transitions (e.g. the nav SearchBar's debounced
    // search emit + a category click) commit in nondeterministic order on
    // next >=15.5.21 — the later commit silently erased the earlier params.
    // useSearchParams tracks native history calls, so the mirror effects
    // and analytics below keep working.
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    if (typeof window !== "undefined") {
      // Filter changes update the querystring on the same path; AnalyticsInit
      // keys its SPA page_view on pathname only (see #7), so a querystring-only
      // filter change fires no page_view. Record the filter context distinctly
      // here instead.
      trackEvent("filter_view", {
        page_location: window.location.origin + (qs ? `${pathname}?${qs}` : pathname),
        filter_date: newRange.from || newRange.to ? "range" : newDate,
        filter_category: newCategory,
      });
    }
  }

  // The `search` mirror state can lag the URL by a render (the nav SearchBar
  // writes ?search= shallowly and the searchParams effect syncs afterwards).
  // Writers that do NOT own search read the LIVE value so a just-committed
  // search isn't resurrected or dropped by their URL rebuild.
  function liveSearch(): string {
    if (typeof window === "undefined") return search;
    return new URLSearchParams(window.location.search).get("search") ?? "";
  }

  // Date and category commit together and write the URL once (#98). The
  // empty-state chips change both in one click; as two setters, the second
  // rebuilt the URL from this render's stale date and range and put the old
  // view back in the address bar.
  function applyFilters(patch: { date?: DateFilter; category?: string }) {
    if (patch.date !== undefined) {
      trackEvent("filter_change", {
        filter_type: "date",
        old_value: rangeActive ? "range" : date,
        new_value: patch.date,
        device: deviceBreakpoint(),
      });
      setDateState(patch.date);
      // Mutual exclusion (issue #45): a discrete preset replaces any range.
      if (rangeActive) setRangeState(EMPTY_RANGE);
    }
    if (patch.category !== undefined) {
      trackEvent("filter_change", {
        filter_type: "category",
        old_value: category,
        new_value: patch.category,
        device: deviceBreakpoint(),
      });
      setCategoryState(patch.category);
    }
    maybeFireStickyEngaged();
    updateURL(
      patch.date ?? date,
      patch.category ?? category,
      liveSearch(),
      patch.date !== undefined ? EMPTY_RANGE : range,
    );
  }

  const setDate = (newDate: DateFilter) => applyFilters({ date: newDate });

  function setRange(r: DateRange) {
    // The picker itself fires date_range_open/apply/clear/cancel — here we
    // only sync state + URL.
    maybeFireStickyEngaged();
    setRangeState(r);
    const active = !!(r.from || r.to);
    // A range replaces the discrete preset; reset it so clearing the range
    // later lands back on the default "Today" view.
    if (active && date !== "today") setDateState("today");
    updateURL(active ? "today" : date, category, liveSearch(), r);
  }

  const setCategory = (newCategory: string) => applyFilters({ category: newCategory });

  function setSearch(newSearch: string) {
    setSearchState(newSearch);
    updateURL(date, category, newSearch, range);
  }

  const fetchEvents = useCallback(
    async (reset: boolean) => {
      const seq = ++fetchSeq.current;
      const isStale = () => seq !== fetchSeq.current;
      setLoading(true);
      setFetchError(false);
      const newOffset = reset ? 0 : offset;
      try {
        // ONE `loadSupabase()` for both queries, and both awaited together.
        // Firing the concert query separately on mount would pull the deferred
        // supabase-js chunk (~35 KB) back onto the LCP path — the exact cost
        // `loadSupabase` exists to avoid — and would need its own copy of the
        // `fetchSeq` staleness guard. Merged here, it inherits it.
        const supabase = await loadSupabase();
        const [mainResult, concertResult, headlinerResult] = await Promise.all([
          getEvents(supabase, {
            date,
            from: range.from ?? undefined,
            to: range.to ?? undefined,
            // AND, not replace. Until 2026-08-26 an active search dropped the
            // category ("make search global across all categories", 2026-04-14),
            // but the chips stayed highlighted and `category=` stayed in the URL
            // while the query ignored both — so the visible filters and the real
            // result set disagreed, and a shared link did not return what it says.
            // `all` still maps to undefined: it means "no category filter", and
            // passing it literally would match nothing.
            category: category === "all" ? undefined : category,
            search: search || undefined,
            offset: newOffset,
            limit: PAGE_SIZE,
            // Whole-window fetch: Query 1 sorts by raw start_time ascending, so
            // ongoing long-runners fill the head of the window and a fixed page
            // cut "today" off mid-morning once the day outgrew it — afternoon /
            // evening events silently vanished behind "Load more" (the
            // 2026-08-01 Rail Corridor report). Ignored by the "past" archive,
            // which keeps offset/limit paging.
            fetchAll: true,
            mockDate: mockDateParam,
          }),
          // Deliberately NOT passing `date` or `from`/`to`: the concert rail is
          // a fixed shelf of what is coming up, not a view of the date filter —
          // concerts sit months out, so none of them are in the windowed main
          // result at all.
          //
          // It DOES inherit `category` and `search`. A date window is the page
          // asking "what is on then"; a search is the user naming what they
          // want, and the rail is the only place on this page a named concert
          // can appear. Unfiltered, a search for "ai" rendered three matching
          // cards beside eight unrelated arena shows.
          getEvents(supabase, {
            concertsOnly: true,
            orderBy: "on_sale_at",
            category: category === "all" ? undefined : category,
            search: search || undefined,
            limit: CONCERT_QUERY_LIMIT,
            mockDate: mockDateParam,
          }),
          // Second, tiny read so the quota always has headliners to place. It
          // takes the SAME search: this read exists to guarantee arena shows
          // reach the quota, so leaving it unfiltered would inject BTS into a
          // search for "jay chou".
          getEvents(supabase, {
            concertsOnly: true,
            source: HEADLINER_SOURCE,
            category: category === "all" ? undefined : category,
            search: search || undefined,
            limit: HEADLINER_QUERY_LIMIT,
            mockDate: mockDateParam,
          }),
        ]);
        const { data, hasMore: more, nextOffset } = mainResult;
        // A newer fetch superseded this one (filter changed mid-flight) — drop
        // this result so a slow earlier request can't clobber the current view.
        if (isStale()) return;
        // Merge by id so a headliner already in the release-time page is not
        // duplicated. The rail's own `fillRailQuota` decides placement.
        const concertSeen = new Set(concertResult.data.map((e) => e.id));
        setConcerts([
          ...concertResult.data,
          ...headlinerResult.data.filter((e) => !concertSeen.has(e.id)),
        ]);
        setConcertCount(concertResult.count);
        // Resume exactly where the server stopped (variable rows per call
        // under fetchAll). Fallback stride covers responses without the field.
        const resumeAt = nextOffset ?? newOffset + PAGE_SIZE;
        if (reset) {
          setEvents(data);
          setOffset(resumeAt);
        } else {
          setEvents((prev) => [...prev, ...data]);
          setOffset(resumeAt);
        }
        setHasMore(more);
        // Reports what the user can SEE, matching the headline number — the DB
        // total would claim results the page never rendered.
        if (search) {
          trackEvent("view_search_results", {
            search_term: search,
            result_count: countRenderedEvents(data),
          });
        }
      } catch (err) {
        if (isStale()) return;
        console.error("Failed to fetch events:", err);
        setFetchError(true);
        trackEvent("fetch_error", {
          source: "events",
          message: err instanceof Error ? err.message : String(err),
          date_filter: range.from || range.to ? "range" : date,
          category,
          has_search: !!search,
        });
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [date, range, category, search, offset, mockDateParam],
  );

  // Always fetch fresh data on mount and when filters change.
  // SSR data (initialEvents) is shown instantly for fast first paint,
  // but the client fetch ensures data is never stale after a page refresh.
  // Not while hydrating: that render holds the build's default filters, and the
  // next one seeds every filter from the URL in one go, so a filtered full load
  // fetches once with the URL's filters instead of once per seeding step.
  const live = useHydrated();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) return;
    fetchEvents(true);
  }, [live, date, category, search, range.from, range.to]);

  // Scroll-depth milestones (25/50/75/100). Fires once per filter combo —
  // a range change is a filter change too, so the range bounds sit in the
  // deps (re-arming the milestone set) and the label attributes to "range"
  // while one is active (review F8).
  useEffect(() => {
    const fired = new Set<number>();
    const onScroll = () => {
      const docHeight = document.documentElement.scrollHeight;
      const viewport = window.innerHeight;
      if (docHeight <= viewport) return;
      const pct = Math.round(((window.scrollY + viewport) / docHeight) * 100);
      for (const m of [25, 50, 75, 100]) {
        if (pct >= m && !fired.has(m)) {
          fired.add(m);
          trackEvent("scroll_depth", { percent: m, date_filter: dateFilterLabel, category });
        }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [date, category, range.from, range.to, dateFilterLabel]);

  return (
    <div className="min-h-screen bg-white">
      {heroVariant && heroDateLabel && (
        <HeroSummary
          events={events}
          totalCount={totalCount}
          variant={heroVariant}
          dateLabel={heroDateLabel}
          categoryLabel={heroCategoryLabel}
          lastRefreshedISO={lastRefreshedISO}
        />
      )}
      {/* Audit #141 sentinel — sits above the sticky strip in document flow.
          When this scrolls out of the viewport, the strip below is in its
          pinned state. */}
      <div ref={stickySentinelRef} aria-hidden="true" className="h-px w-full" />

      <div className="sticky top-14 z-40 bg-white/90 backdrop-blur-md border-b border-[var(--color-border)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-2 sm:py-4">
          {/* Audit #121 (revised per WIG): the live event count is now
              suffixed onto the active date pill (e.g. "Today · 78") rather
              than rendered as an orphaned small-text line above the filters.
              Single source of truth, no visual duplication with the hero
              stat tail, integrated with the primary control instead of
              competing with it. */}
          <div className="sm:hidden">
            <MobileFilters
              date={date}
              category={category}
              onDateChange={setDate}
              onCategoryChange={setCategory}
              mockNow={validMockNow}
              count={totalCount}
              range={range}
              onRangeChange={setRange}
            />
          </div>
          <div className="hidden sm:block space-y-3">
            {/* Issue #45: the range trigger renders INSIDE the pill row via
                DatePills' trailing slot, directly after the presets — a
                dashed "custom" sibling rather than an orphan pushed to the
                far edge of the strip. DatePills reserves its width in the
                overflow measurement, so pills collapse into "More" first. */}
            <DatePills
              active={rangeActive ? null : date}
              onChange={setDate}
              mockNow={validMockNow}
              count={totalCount}
              trailing={
                <DateRangePicker
                  value={range}
                  onChange={setRange}
                  i18nNamespace="dateRange"
                  analyticsPrefix="date_range"
                  mockNow={validMockNow}
                  count={totalCount}
                  disablePast
                  maxAheadDays={30}
                  triggerVariant="pill"
                  showPresets={false}
                />
              }
            />
            <CategoryTabs active={category} onChange={setCategory} />
          </div>
        </div>
      </div>

      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-8 relative">
        {loading && (
          <div
            className="absolute inset-0 z-10 flex items-start justify-center pt-24"
            role="status"
            aria-live="polite"
          >
            <div className="flex items-center gap-3 px-5 py-3 rounded-full bg-white/90 shadow-lg shadow-black/5 backdrop-blur-sm border border-[var(--color-border)]">
              <svg
                className="h-4 w-4 animate-spin text-[var(--color-orange)]"
                viewBox="0 0 24 24"
                fill="none"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              <span className="text-sm font-medium text-[var(--color-text-secondary)]">
                {search ? t("searchingFor", { term: search }) : t("loadingEvents")}
              </span>
            </div>
          </div>
        )}
        <div
          className={
            loading
              ? "opacity-40 transition-opacity duration-200"
              : "transition-opacity duration-200"
          }
        >
          {/* Outside the `events.length > 0` branch on purpose: the concert
              rail has its own query, so a day with no events in the current
              filter should still show what is coming up rather than an empty
              page. */}
          <ConcertRail events={concerts} totalCount={concertCount} mockNow={validMockNow} />
          {events.length > 0 ? (
            <>
              <ExhibitionRail
                events={exhibitionRailEvents}
                mockNow={validMockNow}
                dateFilter={rangeActive ? "range" : date}
              />
              <TimeSections
                events={events}
                dateFilter={rangeActive ? "range" : date}
                mockNow={validMockNow}
                // A search keeps already-ended matches in the result set
                // (getEvents' search carve-out) — hiding a named thing the user
                // asked for is the wrong answer, and it made the hero stat
                // disagree with the list. The cards must therefore say which
                // ones are over.
                markEnded={!!search}
                rangeStartKey={
                  rangeActive
                    ? // to-only range starts "today" (matches getEvents default)
                      (range.from ?? sgtDayOf(validMockNow ?? renderNow))
                    : undefined
                }
              />
            </>
          ) : loading ? null : fetchError ? (
            <div className="text-center py-20">
              {/* Audit #122: collapse the 2-sentence error into one line and
                  thread a /contact recovery link so persistent failures
                  surface as user feedback instead of just bouncing. */}
              <p className="text-[var(--color-text-muted)] text-lg">
                {t("errorPre")}{" "}
                <Link
                  href="/contact"
                  className="underline decoration-[var(--color-orange)] underline-offset-2 hover:text-[var(--color-orange)] transition-colors"
                >
                  {t("errorLink")}
                </Link>
                {t("errorPost")}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => void fetchEvents(true)}
                  className="text-xs font-medium px-4 py-1.5 rounded-full bg-[var(--color-orange)] text-white hover:opacity-90 transition-opacity"
                >
                  {t("retry")}
                </button>
              </div>
            </div>
          ) : search ? (
            // A search that found nothing in the date window can still have
            // matched a CONCERT — the rail runs its own query with no date
            // bound, and measured 2026-09-12 "jay chou" and "bts" each matched
            // zero events and exactly one concert. Now that the rail follows
            // the search, its card IS the answer, so "No matches for jay chou"
            // rendered directly above a visible Jay Chou card would be the same
            // self-contradiction the headline count just stopped making. The
            // rail speaks for itself and this block stands down.
            //
            // Gated on `search` on purpose: with no search the rail is an
            // unrelated shelf, "Nothing here yet" is still true for the date
            // the user picked, and its recovery chips are the useful thing on
            // screen. `concerts` rather than a recomputed rail slice — the rail
            // additionally drops shows that started since the fetch, so in the
            // minutes-wide window where its ONLY match just began this renders
            // nothing instead of the copy. Cheaper than a second copy of the
            // rail's freshness rule drifting from the first.
            concerts.length === 0 ? (
              <div className="text-center py-20">
                <p className="text-[var(--color-text-muted)] text-lg">
                  {t("noMatches", { term: search })}
                </p>
                <p className="mt-2 text-sm text-[var(--color-text-muted)]">{t("noMatchesHint")}</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {/* Audit #123: search-empty recovery chip — flips the date
                    filter to "week" so we hunt the same query across a wider
                    window before forcing the user to clear and start over. */}
                  {date !== "week" && (
                    <button
                      onClick={() => {
                        trackEvent("empty_state_recovery", {
                          action: "search_all_dates",
                          from_search: search,
                          from_date: date,
                        });
                        setDate("week");
                      }}
                      className="text-xs font-medium px-3 py-1.5 rounded-full bg-[var(--color-orange)] text-white hover:opacity-90 transition-opacity"
                    >
                      {t("searchAllDates")}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      trackEvent("empty_state_recovery", {
                        action: "clear_search",
                        from_search: search,
                      });
                      setSearch("");
                    }}
                    className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                  >
                    {t("clearSearch")}
                  </button>
                </div>
              </div>
            ) : null
          ) : (
            <div className="text-center py-20">
              <p className="text-[var(--color-text-muted)] text-lg">{t("nothingHere")}</p>
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">{t("nothingHereHint")}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "weekend_all",
                      from_date: date,
                      from_category: category,
                    });
                    applyFilters({ date: "weekend", category: "all" });
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  {t("chipWeekend")}
                </button>
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "today_all",
                      from_date: date,
                      from_category: category,
                    });
                    applyFilters({ date: "today", category: "all" });
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  {t("chipTodayAll")}
                </button>
                <button
                  onClick={() => {
                    trackEvent("empty_state_recovery", {
                      action: "week_all",
                      from_date: date,
                      from_category: category,
                    });
                    applyFilters({ date: "week", category: "all" });
                  }}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-[var(--color-border)] hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] transition-colors"
                >
                  {t("chipWeek")}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {hasMore && (
        <div className="max-w-[1200px] mx-auto px-6 sm:px-10 pb-12">
          <LoadMore
            onClick={() => {
              trackEvent("load_more_click", {
                current_offset: offset,
                total_count: totalCount,
                date_filter: dateFilterLabel,
                category,
              });
              void fetchEvents(false);
            }}
            loading={loading}
          />
        </div>
      )}

      <Footer />
      <ScrollToTop />
    </div>
  );
}

export default function HomeClient(props: HomeClientProps) {
  return (
    <Suspense>
      <HomeClientInner {...props} />
    </Suspense>
  );
}
