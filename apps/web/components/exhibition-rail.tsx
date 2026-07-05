"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { Event, DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { isAllDayEvent, dedupExhibitionEvents } from "@/lib/event-utils";
import { getTimeDisplay, type TimeKind } from "@/lib/exhibition-time";
import { ExhibitionCard } from "./exhibition-card";
import { ExhibitionEndCard } from "./exhibition-end-card";

export const RAIL_MAX = 8;

const KIND_BUCKET: Record<TimeKind, number> = {
  future: 0,
  urgent: 1,
  new: 2,
  limited: 3,
  daily: 4,
};

const BUCKET_BASE = 100_000;
const DAY_MS = 86_400_000;

function rankForRail(e: Event, now: Date): number {
  const display = getTimeDisplay(e, now);
  const bucket = KIND_BUCKET[display.kind] * BUCKET_BASE;
  const start = new Date(e.start_time).getTime();
  const end = e.end_time ? new Date(e.end_time).getTime() : null;

  // Within each bucket, prefer the most time-relevant event:
  //   future  → soonest opening first  (smallest start − now)
  //   urgent  → soonest closing first  (smallest end − now)
  //   new     → most recently opened   (smallest now − start)
  //   limited → soonest closing first  (smallest end − now)
  //   daily   → tie-break by free
  let secondary = 0;
  if (display.kind === "future") {
    secondary = Math.max(0, Math.round((start - now.getTime()) / DAY_MS));
  } else if (display.kind === "urgent" || display.kind === "limited") {
    secondary = end ? Math.max(0, Math.round((end - now.getTime()) / DAY_MS)) : 9_999;
  } else if (display.kind === "new") {
    secondary = Math.max(0, Math.round((now.getTime() - start) / DAY_MS));
  }

  return bucket + secondary - (e.is_free ? 0.1 : 0);
}

export function ExhibitionRail({
  events,
  mockNow,
  dateFilter = "today",
}: {
  events: Event[];
  mockNow?: Date;
  /** "range" = custom from/to window (issue #45) — treated like any non-today filter (no status pill). */
  dateFilter?: DateFilter | "range";
}) {
  const t = useTranslations("exhibitionRail");
  const [tick, setTick] = useState(0);
  const showStatus = dateFilter === "today";

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(interval);
  }, []);

  const { railEvents, totalCount } = useMemo(() => {
    void tick;
    const now = mockNow ?? new Date();
    // Dedup occurrence-expanded rows so a Daily Mandai event or a year-long
    // NatGallery tour doesn't burn 8 rail slots with the same id; ranking
    // then operates on parent series windows for accurate lifecycle bucketing.
    const all = dedupExhibitionEvents(events).filter((e) => isAllDayEvent(e));
    const ranked = [...all].sort((a, b) => rankForRail(a, now) - rankForRail(b, now));
    return { railEvents: ranked.slice(0, RAIL_MAX), totalCount: all.length };
  }, [events, mockNow, tick]);

  if (totalCount === 0) return null;

  const remaining = totalCount - railEvents.length;
  const now = mockNow ?? new Date();

  return (
    <section className="mb-6" aria-label={t("ariaLabel")}>
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <div className="inline-flex items-baseline gap-1.5">
            <span aria-hidden>🏛️</span>
            <h2 className="font-[family-name:var(--font-display)] font-bold text-base tracking-tight text-[var(--color-text-primary)]">
              {t("title")}
            </h2>
          </div>
          <p className="text-xs text-[var(--color-text-muted)]">
            {t("ongoing", { count: totalCount })}
          </p>
        </div>
        <Link
          href="/exhibitions"
          onClick={() =>
            trackEvent("exhibition_see_all_click", {
              placement: "rail_header",
              remaining: totalCount,
            })
          }
          className="text-xs font-semibold text-[var(--color-orange)] hover:underline"
        >
          {t("seeAll", { count: totalCount })}
        </Link>
      </header>

      <div
        role="list"
        aria-label={t("featuredAriaLabel")}
        className="flex items-stretch gap-2 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-1 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {railEvents.map((event, i) => (
          <div key={event.id} role="listitem" className="snap-start flex">
            <ExhibitionCard
              event={event}
              now={now}
              showStatus={showStatus}
              variant="rail"
              priority={i < 3}
            />
          </div>
        ))}
        {remaining > 0 && (
          <div className="snap-start flex">
            <ExhibitionEndCard remaining={remaining} />
          </div>
        )}
      </div>
    </section>
  );
}
