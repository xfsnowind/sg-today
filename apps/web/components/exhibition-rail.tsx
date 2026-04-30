"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Event, DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { isAllDayEvent } from "@/lib/event-utils";
import { getOpenStatus, type OpenStatus } from "@/lib/museum-hours";
import { ExhibitionCard } from "./exhibition-card";
import { ExhibitionEndCard } from "./exhibition-end-card";

export const RAIL_MAX = 8;

const STATUS_PRIORITY: Record<OpenStatus, number> = {
  open: 0,
  closing_soon: 1,
  opening_soon: 2,
  closed: 3,
};

function rankForRail(e: Event, now: Date, showStatus: boolean): number {
  if (!showStatus) return 0;
  const status = getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name);
  // Prefer closing_soon (urgency) → open → free → others
  let score = STATUS_PRIORITY[status] * 10;
  if (status === "closing_soon") score -= 5;
  if (e.is_free) score -= 1;
  return score;
}

export function ExhibitionRail({
  events,
  mockNow,
  dateFilter = "today",
}: {
  events: Event[];
  mockNow?: Date;
  dateFilter?: DateFilter;
}) {
  const [tick, setTick] = useState(0);
  const showStatus = dateFilter === "today";

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(interval);
  }, []);

  const { railEvents, totalCount } = useMemo(() => {
    void tick;
    const now = mockNow ?? new Date();
    const all = events.filter((e) => isAllDayEvent(e));
    const ranked = [...all].sort(
      (a, b) => rankForRail(a, now, showStatus) - rankForRail(b, now, showStatus),
    );
    return { railEvents: ranked.slice(0, RAIL_MAX), totalCount: all.length };
  }, [events, mockNow, showStatus, tick]);

  if (totalCount === 0) return null;

  const remaining = totalCount - railEvents.length;
  const now = mockNow ?? new Date();

  return (
    <section className="mb-12" aria-label="Exhibitions and Attractions">
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <div className="inline-flex items-baseline gap-1.5">
            <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
              Exhibitions &amp; Attractions
            </h2>
            <span aria-hidden className="text-lg sm:text-xl">
              🏛️
            </span>
          </div>
          <p className="text-sm text-[var(--color-text-muted)]">{totalCount} ongoing</p>
        </div>
        <Link
          href="/exhibitions"
          onClick={() =>
            trackEvent("exhibition_see_all_click", {
              placement: "rail_header",
              remaining: totalCount,
            })
          }
          className="text-sm font-semibold text-[var(--color-orange)] hover:underline"
        >
          See all {totalCount} →
        </Link>
      </header>

      <div
        role="list"
        aria-label="Featured exhibitions"
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {railEvents.map((event, i) => (
          <div key={event.id} role="listitem" className="snap-start">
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
          <div className="snap-start">
            <ExhibitionEndCard remaining={remaining} />
          </div>
        )}
      </div>
    </section>
  );
}
