"use client";

import { useMemo, Suspense } from "react";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { sgtDayOf } from "@sg-today/types";
import type { Event, DateFilter } from "@sg-today/types";
import { HeroSummary } from "@/components/hero-summary";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";
import { ExhibitionRail } from "@/components/exhibition-rail";
import { ConcertRail } from "@/components/concert-rail";
import { excludeFromExhibitionRail } from "@/lib/concert-rail-rank";
import { countRenderedEvents } from "@/lib/events/classify";
import { NOTHING_LEFT_OUT, type LeftOut } from "@/lib/events/sections";
import { ScrollToTop } from "@/components/scroll-to-top";
import { RenderClockOverride, useNow } from "@/lib/render-clock";
import { emptyStateOf, HomeEmptyState } from "./_home/home-empty-state";
import { HomeFilterBar } from "./_home/home-filter-bar";
import { dateViewOf } from "./_home/home-filters";
import { LoadingOverlay } from "./_home/loading-overlay";
import { useConcertRail } from "./_home/use-concert-rail";
import { useHomeEvents } from "./_home/use-home-events";
import { useHomeFilters } from "./_home/use-home-filters";
import { useMockDate } from "./_home/use-mock-date";
import { useScrollDepth } from "./_home/use-scroll-depth";
import { useStickyEngaged } from "./_home/use-sticky-engaged";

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
  /** What the server read and did not put into `initialEvents` (#881). */
  initialLeftOut?: LeftOut;
  initialDate?: DateFilter;
  initialCategory?: string;
  // HeroSummary is rendered inside HomeClient (not above) so its inline
  // {N events} stat tail can update live as the user changes filters.
  // Server-side initial render still emits the H1 + count + sr-only
  // citation in SSR HTML, so non-JS crawlers see the same content.
  heroVariant?: "home" | "date" | "date-category";
  heroDateLabel?: string;
  heroCategoryLabel?: string;
}

function HomeClientInner({
  initialEvents,
  initialCount,
  initialConcerts = [],
  initialConcertCount = 0,
  initialHasMore,
  initialLeftOut = NOTHING_LEFT_OUT,
  initialDate,
  initialCategory,
  heroVariant,
  heroDateLabel,
  heroCategoryLabel,
}: HomeClientProps) {
  const t = useTranslations("home");
  // Render clock for anything derived from "now" during render — see
  // lib/render-clock.tsx (this tree is prerendered on /events/* and /).
  const renderNow = useNow();
  const { mockDate, mockNow } = useMockDate();
  const { sentinelRef, markEngaged } = useStickyEngaged();
  const { filters, search, apply, applyRange, clearSearch } = useHomeFilters({
    initial: { date: initialDate, category: initialCategory },
    mockDate,
    onFilterUsed: markEngaged,
  });
  const { when, category } = filters;
  const dateView = dateViewOf(when);
  useScrollDepth(filters);

  const {
    events,
    leftOut,
    concerts,
    concertCount,
    hasMore,
    offset,
    loading,
    fetchError,
    loadMore,
    retry,
  } = useHomeEvents({
    filters,
    search,
    mockDate,
    initial: {
      events: initialEvents,
      leftOut: initialLeftOut,
      concerts: initialConcerts,
      concertCount: initialConcertCount,
      // The count formula is for a caller that passes no `initialHasMore`.
      hasMore: initialHasMore ?? initialEvents.length < initialCount,
    },
  });
  // The number shown by the hero stat, the active date pill, the range trigger
  // and MobileFilters. DERIVED from `events`, never reported alongside them:
  // until 2026-09-12 all four read getEvents' `dbMatchCount`, the pre-filter PostgREST
  // total, and on prod that evening `?date=week` announced 1,035 above 288
  // rendered cards while the reported `?date=weekend&category=tech&search=ai`
  // announced 5 above 2. A count computed from a different set than the one on
  // screen keeps finding new ways to disagree with it — see countRenderedEvents
  // for how the timed / all-day buckets are counted. The HTML holds only the
  // first 200 one-off events, so its number adds the ones it left out (#881).
  const totalCount = useMemo(() => countRenderedEvents(events) + leftOut.events, [events, leftOut]);
  // Measured 2026-09-03: 24 future music events satisfy BOTH the concert set
  // and `isAllDayEvent` (8 sportshub, 16 sistic — BTS, Jay Chou and Maroon 5
  // among them), because both sources are in NO_TIME_SOURCES and their listing
  // pages carry no clock time. Without this they render in two rails on one
  // screen.
  const concertRail = useConcertRail(concerts, mockNow);
  const exhibitionRailEvents = useMemo(
    () => excludeFromExhibitionRail(events, concertRail.shown),
    [events, concertRail.shown],
  );

  const empty = emptyStateOf({
    eventCount: events.length,
    concertCount: concertRail.shown.length,
    loading,
    fetchError,
    search,
  });

  const page = (
    <div className="min-h-screen bg-white">
      {heroVariant && heroDateLabel && (
        <HeroSummary
          totalCount={totalCount}
          variant={heroVariant}
          dateLabel={heroDateLabel}
          categoryLabel={heroCategoryLabel}
        />
      )}
      <HomeFilterBar
        filters={filters}
        count={totalCount}
        onApply={apply}
        onApplyRange={applyRange}
        sentinelRef={sentinelRef}
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-10 pb-8 relative">
        {loading && (
          <LoadingOverlay
            label={search ? t("searchingFor", { term: search }) : t("loadingEvents")}
          />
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
          <ConcertRail
            events={concertRail.shown}
            totalCount={concertCount}
            now={concertRail.clock}
          />
          {events.length > 0 && (
            <>
              <ExhibitionRail
                events={exhibitionRailEvents}
                leftOut={leftOut.exhibitions}
                dateFilter={dateView}
              />
              <TimeSections
                events={events}
                leftOut={leftOut.sections}
                dateFilter={dateView}
                // A search keeps already-ended matches in the result set
                // (getEvents' search carve-out) — hiding a named thing the user
                // asked for is the wrong answer, and it made the hero stat
                // disagree with the list. The cards must therefore say which
                // ones are over.
                markEnded={!!search}
                // A range with no start begins today, as getEvents reads it.
                rangeStartKey={
                  when.kind === "range"
                    ? (when.range.from ?? sgtDayOf(mockNow ?? renderNow))
                    : undefined
                }
              />
            </>
          )}
          {empty && (
            <HomeEmptyState
              state={empty}
              filters={filters}
              onApply={apply}
              onClearSearch={clearSearch}
              onRetry={retry}
            />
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
  return mockNow ? <RenderClockOverride now={mockNow}>{page}</RenderClockOverride> : page;
}

export default function HomeClient(props: HomeClientProps) {
  return (
    <Suspense>
      <HomeClientInner {...props} />
    </Suspense>
  );
}
