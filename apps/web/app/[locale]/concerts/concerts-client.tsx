"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { Event } from "@sg-today/types";
import { getEvents } from "@sg-today/supabase-client";
import { trackEvent } from "@sg-today/analytics";
import { ChipFilters, ChipFiltersMobile } from "@/components/chip-filters";
import { Footer } from "@/components/footer";
import { EventCard } from "@/components/event-card";
import { cfImageLoader } from "@/lib/image-loader";
import { replaceSearchParams, useRenderSearchParams, useUrlState } from "@/lib/url-state";
import { DateRangePicker } from "@/components/date-range-picker";
import { isRangeActive, parseRangeParams, type DateRange } from "@/lib/date-range";
import {
  CONCERT_FILTER_KEYS,
  applyConcertScope,
  concertFilterCounts,
  matchesConcertFilter,
  parseConcertFilter,
  upcomingConcerts,
  type ConcertFilterKey,
} from "@/lib/concert-filters";
import { dedupConcerts, splitStadiumConcerts } from "@/lib/concert-rail-rank";

/**
 * Concerts run months out — measured to 2027-04 — so the picker's usual 30-day
 * ceiling would put most of the catalogue out of reach. Its built-in presets
 * (today / weekend / +7d / +30d) are all too short for that span, hence
 * `showPresets={false}`.
 */
const MAX_AHEAD_DAYS = 180;

async function loadSupabase() {
  const { getSupabase } = await import("@/lib/supabase");
  return getSupabase();
}

/**
 * 2 columns max, matching `EventGrid` on the home page. EventCard is a
 * HORIZONTAL row (a flex-shrink-0 220px image beside the text) with a natural
 * width around 536px, so a third column squeezed it until the image overflowed
 * the cell and titles wrapped to three words.
 *
 * `priorityFrom` offsets the eager-loading window so only the first few cards
 * ON THE PAGE get `priority`, not the first few of each section.
 */
function ConcertGrid({ events, priorityFrom }: { events: Event[]; priorityFrom: number }) {
  return (
    <div className="grid grid-cols-1 min-[768px]:grid-cols-2 gap-1">
      {events.map((event, i) => (
        <EventCard
          key={event.id}
          event={event}
          priority={priorityFrom + i < 6}
          imageLoader={cfImageLoader}
          singlePerformance
        />
      ))}
    </div>
  );
}

export function ConcertsClient({
  events: initialEvents,
  browseAllSlot,
}: {
  events: Event[];
  browseAllSlot?: React.ReactNode;
}) {
  const t = useTranslations("concerts");
  const tFilters = useTranslations("concerts.filters");

  const [events, setEvents] = useState<Event[]>(initialEvents);

  // 🚨 `now` starts as null, unlike exhibitions-client's
  // `useState(() => new Date())`. There it only feeds chip counts; here it
  // decides list MEMBERSHIP, and the server rendered with the last BUILD time
  // (Cloudflare has no ISR), so a start_time between the two values would put a
  // card in one tree and not the other and React would discard the subtree on
  // hydrate. Null first, then the effect.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const i = setInterval(() => setNow(new Date()), 600_000);
    return () => clearInterval(i);
  }, []);

  const [active, setActiveState] = useUrlState<ConcertFilterKey | null>((params) =>
    parseConcertFilter(params.get("filter")),
  );
  // A malformed bound ("abc", "2026-13-01") throws in the picker's Intl
  // formatters, so validate the way the home page and /exhibitions do (#99).
  const [range, setRangeState] = useUrlState<DateRange>((params) =>
    parseRangeParams(params.get("from"), params.get("to")),
  );
  const search = (useRenderSearchParams().get("search") ?? "").trim().toLowerCase();

  // The server fetch is capped (its payload ships in the HTML), so pull the
  // complete set once mounted. `fetchAll` is count-driven inside getEvents —
  // never a `batch.length < pageSize` heuristic, which has silently truncated
  // this codebase twice.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await getEvents(await loadSupabase(), {
          concertsOnly: true,
          orderBy: "on_sale_at",
          fetchAll: true,
        });
        if (cancelled) return;
        setEvents(data);
      } catch (err) {
        // The SSR payload is already on screen, so a failed refresh degrades to
        // "slightly stale" rather than an empty page.
        console.error("Failed to refresh concerts:", err);
        trackEvent("fetch_error", {
          source: "concerts",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const upcoming = useMemo(() => {
    // Before the clock arrives, trust the query's own `isShowAhead` bound
    // rather than filtering against a value we do not have.
    return dedupConcerts(now ? upcomingConcerts(events, now) : events);
  }, [events, now]);

  // Search + date range, chips NOT applied. Every chip label — including
  // "All · N" — is a promise about what clicking it yields, so all of them
  // count within what the user is already looking at. Before this, typing
  // "BTS" left the strip reading "All · 250 / Just on sale · 32" above a grid
  // of one row.
  const scope = useMemo(
    () => ({ search, from: range.from, to: range.to }),
    [search, range.from, range.to],
  );
  const scoped = useMemo(() => applyConcertScope(upcoming, scope), [upcoming, scope]);

  // The hero/see-all number tracks the scoped set for the same reason.
  const totalCount = scoped.length;

  const counts = useMemo(
    () => concertFilterCounts(upcoming, now ?? new Date(0), scope),
    [upcoming, now, scope],
  );

  const filtered = useMemo(() => {
    const clock = now ?? new Date(0);
    // `scoped` already carries search + range, so only the chip axis is left.
    const out = scoped.filter((e) => matchesConcertFilter(e, active, clock));
    return out;
  }, [scoped, active, now]);

  // Two labelled blocks instead of one undifferentiated grid. `orderBy:
  // "on_sale_at"` from the query buries every Sports Hub show behind ~250
  // SISTIC rows, so the split both surfaces them AND makes the boundary
  // visible.
  //
  // `now` is threaded in rather than left to the comparator's default so the
  // ORDER and the BADGES read the same clock — a fresh `new Date()` inside the
  // sort would drift from the one the cards use. Before the clock arrives it
  // falls back to epoch, which makes every release look already-past and so
  // yields plain show-date order: the same list the server rendered, which is
  // what keeps hydration stable (see the `now` state above).
  const { stadium, rest } = useMemo(
    () => splitStadiumConcerts(filtered, now ?? new Date(0)),
    [filtered, now],
  );

  const setActive = (next: ConcertFilterKey | null) => {
    trackEvent("concert_filter_change", {
      old_value: active ?? "all",
      new_value: next ?? "all",
      total_count: totalCount,
    });
    setActiveState(next);
    // URL writes go through the native History API, not the router: this page
    // is prerendered (see lib/url-state.ts), and the router this file used to
    // take from next/navigation wrote /concerts?… on /zh/concerts, dropping the
    // locale.
    replaceSearchParams({ filter: next });
  };

  const setRange = (r: DateRange) => {
    setRangeState(r);
    replaceSearchParams({ from: r.from, to: r.to });
  };

  const backLink = (
    <Link
      href="/"
      className="text-sm font-semibold text-[var(--color-orange)] hover:underline inline-flex items-center gap-1"
    >
      <span aria-hidden>←</span> {t("backHome")}
    </Link>
  );

  const heading = (
    <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
      {t.rich("pageHeading", {
        city: (chunks) => <span className="text-[var(--color-orange)]">{chunks}</span>,
      })}
    </h1>
  );

  // Layer 1 — nothing at all. A simplified layout with no sticky filter bar:
  // offering filters over an empty set is offering a control that cannot do
  // anything.
  //
  // 🚨 Keyed on the UNSCOPED pool, not `totalCount`. Once `totalCount` became
  // scope-aware (so the chips stop lying during a search), a search matching
  // nothing would otherwise render "No upcoming concerts" AND drop the filter
  // bar — telling the user the site has no concerts and removing the only
  // control that could undo their search. That is Layer 2's job, which keeps
  // the bar precisely so they can get back out.
  if (upcoming.length === 0) {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <main className="flex-1 max-w-[1200px] mx-auto px-4 sm:px-10 pt-4 sm:pt-6 pb-2">
          {backLink}
          {heading}
          <p className="mt-4 text-[var(--color-text-muted)]">{t("noConcerts")}</p>
        </main>
        {browseAllSlot}
        <Footer />
      </div>
    );
  }

  const filtersActive = active !== null || isRangeActive(range) || !!search;
  const filters = {
    keys: CONCERT_FILTER_KEYS,
    labels: {
      all: tFilters("all", { count: totalCount }),
      "opening-soon": tFilters("openingSoon"),
      "on-sale-recent": tFilters("onSaleRecent"),
      "has-tickets": tFilters("hasTickets"),
    },
    counts,
    active,
    onChange: setActive,
  };

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-4 sm:pt-6 pb-6 w-full">
        {backLink}
        {heading}
        <p className="mt-3 text-base text-[var(--color-text-secondary)] max-w-2xl">{t("intro")}</p>
      </header>

      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-[var(--color-border)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-2.5 flex items-center gap-2">
          {/* Two genuinely different components, not a CSS variant — the mobile
              one is a native <select> under a styled pill. */}
          <div className="hidden sm:flex flex-wrap items-center gap-2">
            <ChipFilters {...filters} />
          </div>
          <div className="sm:hidden">
            <ChipFiltersMobile {...filters} ariaLabel={tFilters("ariaLabel")} />
          </div>
          <div className="ml-auto">
            <DateRangePicker
              value={range}
              onChange={setRange}
              i18nNamespace="concerts.datePicker"
              analyticsPrefix="concerts_date"
              disablePast
              maxAheadDays={MAX_AHEAD_DAYS}
              showPresets={false}
              count={filtered.length}
            />
          </div>
        </div>
      </div>

      <main className="flex-1 max-w-[1200px] mx-auto px-4 sm:px-10 pt-6 pb-10 w-full">
        {filtersActive && (
          <p className="text-sm text-[var(--color-text-muted)] mb-4">
            {t("matchingCount", { count: filtered.length })}
          </p>
        )}

        {/* Layer 2 — filtered down to nothing. The filter bar STAYS, because
            the user needs the control that got them here to get back out. */}
        {filtered.length === 0 ? (
          <p className="text-base text-[var(--color-text-muted)] py-8">{t("noResults")}</p>
        ) : (
          <>
            {/* Sports Hub block first. Rendered only when it has rows — an
                empty section with a heading reads as a loading failure. */}
            {stadium.length > 0 && (
              <section aria-labelledby="stadium-heading" className="mb-8">
                <div className="mb-3">
                  <h2
                    id="stadium-heading"
                    className="font-[family-name:var(--font-display)] text-xl sm:text-2xl font-bold tracking-tight inline-flex items-baseline gap-2"
                  >
                    <span aria-hidden>🏟️</span>
                    {t("stadiumSection")}
                    <span className="text-sm font-semibold text-[var(--color-text-muted)] tabular-nums">
                      {stadium.length}
                    </span>
                  </h2>
                  <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">{t("stadiumSub")}</p>
                </div>
                <ConcertGrid events={stadium} priorityFrom={0} />
              </section>
            )}

            {/* Everything else. The heading is suppressed when there is no
                stadium block above it, since "Everywhere else" only means
                something as a contrast. */}
            {rest.length > 0 && (
              <section aria-labelledby={stadium.length > 0 ? "rest-heading" : undefined}>
                {stadium.length > 0 && (
                  <h2
                    id="rest-heading"
                    className="mb-3 font-[family-name:var(--font-display)] text-xl sm:text-2xl font-bold tracking-tight inline-flex items-baseline gap-2"
                  >
                    {t("restSection")}
                    <span className="text-sm font-semibold text-[var(--color-text-muted)] tabular-nums">
                      {rest.length}
                    </span>
                  </h2>
                )}
                <ConcertGrid events={rest} priorityFrom={stadium.length} />
              </section>
            )}
          </>
        )}
      </main>

      {browseAllSlot}
      <Footer />
    </div>
  );
}
