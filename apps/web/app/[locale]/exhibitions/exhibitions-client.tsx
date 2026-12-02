"use client";

import { useEffect, useMemo, useRef, useState } from "react";
// useRouter is the locale-aware wrapper from next-intl: a relative
// `router.replace("/exhibitions?...")` keeps the active /zh prefix instead
// of dropping it. useSearchParams stays on next/navigation since search
// params are locale-independent.
import { Link, useRouter } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import type { Event } from "@sg-today/types";
import { Footer } from "@/components/footer";
import { isAllDayEvent } from "@/lib/event-utils";
import { classify, EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";
import { getOpenStatus } from "@/lib/museum-hours";
import {
  ExhibitionFilters,
  ExhibitionFiltersMobile,
  type FilterCounts,
  type FilterKey,
} from "./exhibition-filters";
import { parseRangeParams } from "@/components/date-range-picker";
import { LastChanceRail } from "./last-chance-rail";
import { RecentlyEnded } from "./recently-ended";
import { TypeSection } from "./type-section";
import { VisitDatePicker, type VisitRange } from "./visit-date-picker";
import { useRenderClock } from "@/lib/render-clock";

const SPARSE_THRESHOLD = 3;

const ALL_FILTER_KEYS: FilterKey[] = ["open", "free", "family", "indoor", "outdoor"];

function parseFilterParam(s: string | null): FilterKey | null {
  if (!s) return null;
  const k = s.trim();
  return (ALL_FILTER_KEYS as string[]).includes(k) ? (k as FilterKey) : null;
}

function bucketByType(events: Event[]): Record<ExhibitionType, Event[]> {
  const buckets: Record<ExhibitionType, Event[]> = {
    art_galleries: [],
    performances: [],
    gardens_outdoors: [],
    wildlife_nature: [],
    heritage_culture: [],
    light_immersive: [],
    family_theme_parks: [],
    other_experiences: [],
  };
  for (const e of events) {
    const { type } = classify(e);
    buckets[type].push(e);
  }
  // Fold sparse types into "other_experiences"
  for (const t of Object.keys(buckets) as ExhibitionType[]) {
    if (t === "other_experiences") continue;
    if (buckets[t].length > 0 && buckets[t].length < SPARSE_THRESHOLD) {
      buckets.other_experiences.push(...buckets[t]);
      buckets[t] = [];
    }
  }
  return buckets;
}

const TYPE_ORDER: ExhibitionType[] = (Object.keys(EXHIBITION_TYPE_META) as ExhibitionType[]).sort(
  (a, b) => EXHIBITION_TYPE_META[a].order - EXHIBITION_TYPE_META[b].order,
);

export function ExhibitionsClient({
  events,
  browseAllSlot,
}: {
  events: Event[];
  // Optional server-rendered <BrowseAllNav /> mounted above <Footer> (#106).
  // Lifted in from the server page so we keep the client component free of
  // server-only imports while still placing the nav inside the same shell
  // that owns <Footer>.
  browseAllSlot?: React.ReactNode;
}) {
  const t = useTranslations("exhibitions");

  // The render clock (lib/render-clock.tsx), not a local `new Date()`. `now`
  // decides list MEMBERSHIP here — Last chance, Recently ended, Open now — and
  // this page is prerendered, so the hydrating render must use the clock the
  // HTML was built with or React throws the server tree away. The provider
  // then switches to the real time and ticks every 10 minutes.
  const { now, live } = useRenderClock();

  const router = useRouter();
  const searchParams = useSearchParams();

  const [active, setActiveState] = useState<FilterKey | null>(() =>
    parseFilterParam(searchParams.get("filter")),
  );

  // Review F1/F9: raw params crash the picker's Intl formatters on Invalid
  // Dates ("2026-7-5", "2026-13-01") — validate like the home page does.
  const [visit, setVisitState] = useState<VisitRange>(() =>
    parseRangeParams(searchParams.get("from"), searchParams.get("to")),
  );

  // Nav search on this page filters IN PLACE: the layout <SearchBar> writes
  // ?search= onto /exhibitions instead of bouncing to the home page, and we
  // read it reactively here (no local state — the URL is the source of truth,
  // so back/forward and the SearchBar clear button all just work).
  const search = (searchParams.get("search") ?? "").trim().toLowerCase();

  const setVisit = (r: VisitRange) => {
    setVisitState(r);
    const params = new URLSearchParams(searchParams.toString());
    if (r.from) params.set("from", r.from);
    else params.delete("from");
    if (r.to) params.set("to", r.to);
    else params.delete("to");
    const qs = params.toString();
    router.replace(`/exhibitions${qs ? `?${qs}` : ""}`, { scroll: false });
  };

  const exhibitions = useMemo(() => events.filter((e) => isAllDayEvent(e)), [events]);
  const totalCount = exhibitions.length;

  const counts: FilterCounts = useMemo(
    () => ({
      open: exhibitions.filter(
        (e) => getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name) === "open",
      ).length,
      free: exhibitions.filter((e) => e.is_free).length,
      family: exhibitions.filter((e) => e.category?.includes("family")).length,
      indoor: exhibitions.filter((e) => classify(e).indoorOutdoor !== "outdoor").length,
      outdoor: exhibitions.filter((e) => classify(e).indoorOutdoor !== "indoor").length,
    }),
    [exhibitions, now],
  );

  const setActive = (next: FilterKey | null) => {
    trackEvent("exhibition_filter_change", {
      old_value: active ?? "all",
      new_value: next ?? "all",
      total_count: totalCount,
    });
    setActiveState(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("filter", next);
    else params.delete("filter");
    const qs = params.toString();
    router.replace(`/exhibitions${qs ? `?${qs}` : ""}`, { scroll: false });
  };

  // #127 — when "Open now" is the active filter and the open-count drops on a
  // `now` tick (every 10 minutes), surface a transient toast so users notice
  // venues silently leaving the list mid-session. Compares the previous open
  // count to the current one; ignores the first LIVE reading. The hydrating
  // render counts against the build clock, so a page built at 14:00 and
  // opened at 22:00 would otherwise "close" every gallery on load.
  const prevOpenCountRef = useRef<number | null>(null);
  const [closedToast, setClosedToast] = useState<{ delta: number; key: number } | null>(null);
  useEffect(() => {
    if (!live) return;
    const current = counts.open;
    const prev = prevOpenCountRef.current;
    prevOpenCountRef.current = current;
    if (active !== "open") return;
    if (prev === null) return;
    const delta = prev - current;
    if (delta > 0) {
      setClosedToast({ delta, key: Date.now() });
    }
  }, [counts.open, active, live]);
  useEffect(() => {
    if (!closedToast) return;
    const timer = setTimeout(() => setClosedToast(null), 6000);
    return () => clearTimeout(timer);
  }, [closedToast]);

  const filtered = useMemo(() => {
    let list = exhibitions;

    // Visit-date range filter (overlap test)
    if (visit.from || visit.to) {
      const fromMs = visit.from ? new Date(`${visit.from}T00:00:00+08:00`).getTime() : -Infinity;
      const toMs = visit.to ? new Date(`${visit.to}T23:59:59+08:00`).getTime() : Infinity;
      list = list.filter((e) => {
        const start = new Date(e.start_time).getTime();
        const end = e.end_time ? new Date(e.end_time).getTime() : Infinity;
        return start <= toMs && end >= fromMs;
      });
    }

    // In-page search — narrows the current view (stacks with chip + visit
    // filters) across title, venue name, and description.
    if (search) {
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(search) ||
          (e.venue?.name ?? "").toLowerCase().includes(search) ||
          (e.description ?? "").toLowerCase().includes(search),
      );
    }

    if (active === null) return list;
    return list.filter((e) => {
      if (active === "free") return e.is_free;
      if (active === "family") return e.category?.includes("family") ?? false;
      if (active === "indoor") return classify(e).indoorOutdoor !== "outdoor";
      if (active === "outdoor") return classify(e).indoorOutdoor !== "indoor";
      if (active === "open") {
        return getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name) === "open";
      }
      return true;
    });
  }, [exhibitions, active, visit, search, now]);

  const buckets = useMemo(() => bucketByType(filtered), [filtered]);

  // Last chance window is "today → today + 7d". Show the rail when the visit
  // window (or no visit window at all) overlaps that range; hide it only for
  // pure-future visits like "from=2026-09-01" where last-chance-from-today is
  // irrelevant. Recently ended uses the analogous "before today" check.
  const todayMs = now.getTime();
  const visitFromMs = visit.from
    ? new Date(`${visit.from}T00:00:00+08:00`).getTime()
    : Number.NEGATIVE_INFINITY;
  const visitToMs = visit.to
    ? new Date(`${visit.to}T23:59:59+08:00`).getTime()
    : Number.POSITIVE_INFINITY;
  const showLastChance = visitToMs >= todayMs && visitFromMs <= todayMs + 7 * 86_400_000;
  const showRecentlyEnded = visitFromMs <= todayMs;

  const backLink = (
    <Link
      href="/"
      onClick={() => trackEvent("exhibition_back_home_click", { placement: "hero_back_link" })}
      className="inline-flex items-center gap-1 text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-orange)] transition-colors"
    >
      <span aria-hidden>←</span>
      <span>{t("backToAll")}</span>
    </Link>
  );

  if (totalCount === 0) {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <main className="flex-1 max-w-[1200px] mx-auto px-4 sm:px-10 pt-4 sm:pt-6 pb-2">
          {backLink}
          <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
            {t.rich("pageHeading", {
              city: (chunks) => <span className="text-[var(--color-orange)]">{chunks}</span>,
            })}
          </h1>
          <p className="mt-4 text-[var(--color-text-muted)]">{t("noExhibitions")}</p>
        </main>
        {browseAllSlot}
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="max-w-[1200px] mx-auto px-4 sm:px-10 pt-4 sm:pt-6 pb-6 w-full">
        {backLink}
        <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-black tracking-tight leading-[1.1]">
          {t.rich("pageHeading", {
            city: (chunks) => <span className="text-[var(--color-orange)]">{chunks}</span>,
          })}
          <span
            aria-hidden
            className="ml-2 sm:ml-3 align-baseline whitespace-nowrap font-normal tracking-normal text-base sm:text-lg text-[var(--color-text-secondary)]"
          >
            <span className="font-bold text-[var(--color-green)] tabular-nums">{totalCount}</span>{" "}
            <span>{t("ongoingWord")}</span>
          </span>
        </h1>
        <p className="sr-only">
          {totalCount} exhibitions, museums, gardens, and attractions running in Singapore,
          refreshed daily from 20+ official sources.
        </p>
      </header>

      <div className="sticky top-14 z-40 bg-white/90 backdrop-blur-md border-b border-[var(--color-border)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-2.5 flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Mobile: compact <select> pill, paired with VisitDatePicker. */}
          <div className="flex sm:hidden items-center gap-2">
            <ExhibitionFiltersMobile
              active={active}
              totalCount={totalCount}
              counts={counts}
              onChange={setActive}
            />
            <VisitDatePicker value={visit} onChange={setVisit} />
          </div>
          {/* Desktop unchanged: chip strip + visit-date picker. */}
          <div className="hidden sm:flex flex-wrap items-center gap-3">
            <ExhibitionFilters
              active={active}
              totalCount={totalCount}
              counts={counts}
              onChange={setActive}
            />
            <VisitDatePicker value={visit} onChange={setVisit} />
          </div>
        </div>
        {closedToast && (
          <div
            role="status"
            aria-live="polite"
            className="max-w-[1200px] mx-auto px-4 sm:px-10 pb-2 -mt-1"
          >
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
              <span aria-hidden>⏳</span>
              {t("closedToast", { count: closedToast.delta })}
            </span>
          </div>
        )}
      </div>

      <main className="flex-1 max-w-[1200px] mx-auto px-4 sm:px-10 pt-6 pb-10 w-full">
        {showLastChance && <LastChanceRail events={filtered} now={now} />}

        {(active !== null || visit.from || visit.to || search) && (
          <p className="text-sm text-[var(--color-text-muted)] mb-4">
            {t("matchingCount", { count: filtered.length })}
          </p>
        )}

        {filtered.length === 0 ? (
          <p className="text-base text-[var(--color-text-muted)] py-8">{t("noResults")}</p>
        ) : (
          TYPE_ORDER.map((type) => (
            <TypeSection key={type} type={type} events={buckets[type]} now={now} showStatus />
          ))
        )}

        {showRecentlyEnded && <RecentlyEnded events={events} now={now} />}
      </main>
      {browseAllSlot}
      <Footer />
    </div>
  );
}
