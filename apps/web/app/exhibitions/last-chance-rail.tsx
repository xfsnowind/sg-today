"use client";

import Image from "next/image";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getTimeDisplay, type TimeDisplay } from "@/lib/exhibition-time";

const URGENT_LIMIT = 8;

export function LastChanceRail({ events, now }: { events: Event[]; now: Date }) {
  const urgent = events
    .map((e) => ({ event: e, display: getTimeDisplay(e, now) }))
    .filter(({ display }) => display.kind === "urgent")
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
      <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:thin]">
        {urgent.map(({ event, display }) => (
          <MiniCard key={event.id} event={event} display={display} />
        ))}
      </div>
    </section>
  );
}

function MiniCard({ event, display }: { event: Event; display: TimeDisplay }) {
  return (
    <a
      href={event.source_url || event.ticket_url || "#"}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() =>
        trackEvent("exhibition_card_click", {
          event_title: event.title,
          event_source: event.source,
          is_free: event.is_free,
          time_kind: display.kind,
        })
      }
      className="snap-start group flex-shrink-0 w-[260px] flex gap-2 p-2 rounded-lg bg-white border border-[var(--color-border)] hover:bg-red-50 hover:border-red-200 transition-colors"
    >
      <div className="relative w-[60px] h-[60px] rounded-md overflow-hidden flex-shrink-0 bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
        {event.image_url ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            sizes="60px"
            quality={50}
            loading="lazy"
            className="object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xl opacity-15">
            🎨
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0 flex flex-col justify-center">
        <h3 className="font-semibold leading-tight line-clamp-1 text-sm text-[var(--color-text-primary)] group-hover:text-red-700 transition-colors">
          {event.title}
        </h3>
        <p className="text-[11px] text-red-700 font-semibold mt-0.5 truncate">🔥 {display.text}</p>
        {event.is_free && (
          <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--color-orange)] mt-0.5">
            Free
          </p>
        )}
      </div>
    </a>
  );
}
