"use client";

import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";
import { getTimeDisplay } from "@/lib/exhibition-time";

const URGENT_LIMIT = 6;

export function LastChanceRail({
  events,
  now,
  showStatus,
}: {
  events: Event[];
  now: Date;
  showStatus: boolean;
}) {
  const urgent = events
    .filter((e) => getTimeDisplay(e, now).kind === "urgent")
    .slice(0, URGENT_LIMIT);
  if (urgent.length === 0) return null;
  return (
    <section className="mb-10" aria-label="Last chance — closing soon">
      <header className="mb-4 flex items-baseline gap-3">
        <span aria-hidden className="text-lg">
          🔥
        </span>
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-red-700">
          Last chance
        </h2>
        <p className="text-sm text-[var(--color-text-muted)]">
          closing within 7 days · {urgent.length}
        </p>
      </header>
      <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 [scrollbar-width:thin]">
        {urgent.map((e, i) => (
          <div key={e.id} className="snap-start">
            <ExhibitionCard
              event={e}
              now={now}
              showStatus={showStatus}
              variant="rail"
              priority={i < 2}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
