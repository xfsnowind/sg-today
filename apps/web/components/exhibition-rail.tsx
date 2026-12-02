"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { Event, DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { RailHeader } from "./rail-header";
import { isAllDayEvent, dedupExhibitionEvents } from "@/lib/event-utils";
import { getTimeDisplay, type TimeKind } from "@/lib/exhibition-time";
import { ExhibitionCard } from "./exhibition-card";
import { ExhibitionEndCard } from "./exhibition-end-card";
import { useNow } from "@/lib/render-clock";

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
  const showStatus = dateFilter === "today";
  // The render clock, not `new Date()`: the rank below decides which cards
  // the rail SHOWS, so a prerendered page's HTML (built at 03:10) and the
  // visitor's hydrating render must rank against the same instant, or React
  // discards the server tree. It also carries the 10-minute tick this rail
  // used to run itself.
  const clock = useNow();
  const now = mockNow ?? clock;

  const { railEvents, totalCount } = useMemo(() => {
    // Dedup occurrence-expanded rows so a Daily Mandai event or a year-long
    // NatGallery tour doesn't burn 8 rail slots with the same id; ranking
    // then operates on parent series windows for accurate lifecycle bucketing.
    const all = dedupExhibitionEvents(events).filter((e) => isAllDayEvent(e));
    const ranked = [...all].sort((a, b) => rankForRail(a, now) - rankForRail(b, now));
    return { railEvents: ranked.slice(0, RAIL_MAX), totalCount: all.length };
  }, [events, now]);

  if (totalCount === 0) return null;

  const remaining = totalCount - railEvents.length;

  return (
    <section className="mb-6" aria-label={t("ariaLabel")}>
      <RailHeader
        icon="🏛️"
        title={t("title")}
        countLabel={t("ongoing", { count: totalCount })}
        href="/exhibitions"
        seeAllLabel={t("seeAll", { count: totalCount })}
        onSeeAllClick={() =>
          trackEvent("exhibition_see_all_click", {
            placement: "rail_header",
            remaining: totalCount,
          })
        }
      />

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
