"use client";

import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";
import { getTimeDisplay } from "@/lib/exhibition-time";

const URGENT_LIMIT = 8;

export function LastChanceRail({ events, now }: { events: Event[]; now: Date }) {
  const urgent = events
    .filter((e) => getTimeDisplay(e, now).kind === "urgent")
    .slice(0, URGENT_LIMIT);
  if (urgent.length === 0) return null;
  return (
    <section className="mb-6" aria-label="Last chance — closing soon">
      <header className="mb-2 flex items-baseline gap-2">
        <span aria-hidden>🔥</span>
        <h2 className="font-[family-name:var(--font-display)] font-bold text-base tracking-tight text-red-700">
          Last chance
        </h2>
        <p className="text-xs text-[var(--color-text-muted)]">
          closing within 7 days · {urgent.length}
        </p>
      </header>
      <div className="flex items-stretch gap-2 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:thin]">
        {urgent.map((e, i) => (
          <div key={e.id} className="snap-start flex">
            <ExhibitionCard event={e} now={now} variant="rail" priority={i < 2} bordered={false} />
          </div>
        ))}
      </div>
    </section>
  );
}
