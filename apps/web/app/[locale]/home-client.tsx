"use client";

import { useEffect, useMemo, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { sgtDayOf } from "@sg-today/types";
import type { Event, DateFilter } from "@sg-today/types";
import { Link } from "@/i18n/navigation";
import { HeroSummary } from "@/components/hero-summary";
import { DatePills } from "@/components/date-pills";
import { DateRangePicker } from "@/components/date-range-picker";
import { CategoryTabs } from "@/components/category-tabs";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";
import { ExhibitionRail } from "@/components/exhibition-rail";
import { ConcertRail } from "@/components/concert-rail";
import { excludeFromExhibitionRail, selectConcertRail } from "@/lib/concert-rail-rank";
import { countRenderedEvents } from "@/lib/event-utils";
import { ScrollToTop } from "@/components/scroll-to-top";
import { MobileFilters } from "@/components/mobile-filters";
import { useNow } from "@/lib/render-clock";
import { dateViewOf, presetOf, rangeOf } from "./_home/home-filters";
import { useHomeEvents } from "./_home/use-home-events";
import { useHomeFilters } from "./_home/use-home-filters";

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

  // Dev-only: mock current datetime via ?mockDate=YYYY-MM-DDTHH:mm:ss (treated as SGT).
  // Raw params on purpose: the dev server renders per request WITH the query,
  // and the mount fetch must already carry the mocked date.
  const rawParams = useSearchParams();
  const mockDateParam =
    process.env.NODE_ENV !== "production" ? (rawParams.get("mockDate") ?? undefined) : undefined;
  const mockNow = mockDateParam ? new Date(mockDateParam + "+08:00") : undefined;
  const validMockNow = mockNow && !isNaN(mockNow.getTime()) ? mockNow : undefined;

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

  const { filters, search, apply, applyRange, clearSearch } = useHomeFilters({
    initial: { date: initialDate, category: initialCategory },
    mockDate: mockDateParam,
    onFilterUsed: maybeFireStickyEngaged,
  });
  const { category } = filters;
  const date = presetOf(filters.when);
  const range = rangeOf(filters.when);
  const dateView = dateViewOf(filters.when);

  const { events, concerts, concertCount, hasMore, offset, loading, fetchError, loadMore, retry } =
    useHomeEvents({
      filters,
      search,
      mockDate: mockDateParam,
      initial: {
        events: initialEvents,
        concerts: initialConcerts,
        concertCount: initialConcertCount,
        // The count formula is for a caller that passes no `initialHasMore`.
        hasMore: initialHasMore ?? initialEvents.length < initialCount,
      },
    });
  // The number shown by the hero stat, the active date pill, the range trigger
  // and MobileFilters. DERIVED from `events`, never reported alongside them:
  // until 2026-09-12 all four read getEvents' `count`, the pre-filter PostgREST
  // total, and on prod that evening `?date=week` announced 1,035 above 288
  // rendered cards while the reported `?date=weekend&category=tech&search=ai`
  // announced 5 above 2. A count computed from a different set than the one on
  // screen keeps finding new ways to disagree with it — see countRenderedEvents
  // for how the timed / all-day buckets are counted.
  const totalCount = useMemo(() => countRenderedEvents(events), [events]);
  // Measured 2026-09-03: 24 future music events satisfy BOTH the concert set
  // and `isAllDayEvent` (8 sportshub, 16 sistic — BTS, Jay Chou and Maroon 5
  // among them), because both sources are in NO_TIME_SOURCES and their listing
  // pages carry no clock time. Without this they render in two rails on one
  // screen.
  const exhibitionRailEvents = useMemo(
    () => excludeFromExhibitionRail(events, selectConcertRail(concerts, null)),
    [events, concerts],
  );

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
          trackEvent("scroll_depth", { percent: m, date_filter: dateView, category });
        }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [date, category, range.from, range.to, dateView]);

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
              onDateChange={(next) => apply({ date: next })}
              onCategoryChange={(next) => apply({ category: next })}
              mockNow={validMockNow}
              count={totalCount}
              range={range}
              onRangeChange={applyRange}
            />
          </div>
          <div className="hidden sm:block space-y-3">
            {/* Issue #45: the range trigger renders INSIDE the pill row via
                DatePills' trailing slot, directly after the presets — a
                dashed "custom" sibling rather than an orphan pushed to the
                far edge of the strip. DatePills reserves its width in the
                overflow measurement, so pills collapse into "More" first. */}
            <DatePills
              active={dateView === "range" ? null : dateView}
              onChange={(next) => apply({ date: next })}
              mockNow={validMockNow}
              count={totalCount}
              trailing={
                <DateRangePicker
                  value={range}
                  onChange={applyRange}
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
            <CategoryTabs active={category} onChange={(next) => apply({ category: next })} />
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
                dateFilter={dateView}
              />
              <TimeSections
                events={events}
                dateFilter={dateView}
                mockNow={validMockNow}
                // A search keeps already-ended matches in the result set
                // (getEvents' search carve-out) — hiding a named thing the user
                // asked for is the wrong answer, and it made the hero stat
                // disagree with the list. The cards must therefore say which
                // ones are over.
                markEnded={!!search}
                rangeStartKey={
                  dateView === "range"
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
                  onClick={retry}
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
                        apply({ date: "week" });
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
                      clearSearch();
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
                    apply({ date: "weekend", category: "all" });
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
                    apply({ date: "today", category: "all" });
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
                    apply({ date: "week", category: "all" });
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
                date_filter: dateView,
                category,
              });
              loadMore();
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
