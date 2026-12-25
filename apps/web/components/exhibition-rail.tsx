"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { Event, DateView } from "@sg-today/types";
import { Rail } from "./rail";
import { rankExhibitions } from "@/lib/exhibition-rail-rank";
import { ExhibitionCard } from "./exhibition-card";
import { useNow } from "@/lib/render-clock";

export const RAIL_MAX = 8;

export function ExhibitionRail({
  events,
  leftOut = 0,
  dateFilter = "today",
}: {
  events: Event[];
  /** Exhibitions to count that are not in `events`. */
  leftOut?: number;
  /** "range" = custom from/to window (issue #45) — treated like any non-today filter (no status pill). */
  dateFilter?: DateView;
}) {
  const t = useTranslations("exhibitionRail");
  const showStatus = dateFilter === "today";
  // The render clock, not `new Date()`: the rank below decides which cards
  // the rail SHOWS, so a prerendered page's HTML (built at 03:10) and the
  // visitor's hydrating render must rank against the same instant, or React
  // discards the server tree. It also carries the 10-minute tick this rail
  // used to run itself.
  const now = useNow();

  const ranked = useMemo(() => rankExhibitions(events, now), [events, now]);
  const railEvents = ranked.slice(0, RAIL_MAX);
  const totalCount = ranked.length + leftOut;

  if (ranked.length === 0) return null;

  return (
    <Rail
      namespace="exhibitionRail"
      icon="🏛️"
      countLabel={t("ongoing", { count: totalCount })}
      href="/exhibitions"
      seeAllEvent="exhibition_see_all_click"
      total={totalCount}
      shown={railEvents.length}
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
    </Rail>
  );
}
