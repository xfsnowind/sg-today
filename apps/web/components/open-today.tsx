"use client";

import type { Event } from "@sg-today/types";

function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}

const NO_TIME_SOURCES = new Set(["esplanade", "natgallery", "sportshub", "visitsg", "onepa"]);

export function OpenToday({ events }: { events: Event[] }) {
  // Filter to events without specific times (all-day / exhibition type)
  const openEvents = events.filter(
    (e) => isMidnightUtc(e.start_time) && (NO_TIME_SOURCES.has(e.source) || e.source === "sistic"),
  );

  if (openEvents.length === 0) return null;

  return (
    <section className="mb-10">
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
          <span className="mr-2">🏛️</span>
          Open Today
          <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
            {openEvents.length}
          </span>
        </h2>
        <span className="text-xs text-[var(--color-text-muted)]">Visit anytime during opening hours</span>
      </div>

      <div className="flex gap-3 overflow-x-auto scrollbar-none pb-2 -mx-2 px-2">
        {openEvents.slice(0, 12).map((event) => (
          <a
            key={event.id}
            href={event.source_url || event.ticket_url || "#"}
            target="_blank"
            rel="noopener noreferrer"
            className="group shrink-0 w-[200px] sm:w-[220px] rounded-xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-md transition-shadow"
          >
            {/* Image */}
            <div className="aspect-[4/3] bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)] overflow-hidden">
              {event.image_url ? (
                <img
                  src={event.image_url}
                  alt={event.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  loading="lazy"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-3xl opacity-20">
                  🎨
                </div>
              )}
            </div>

            {/* Info */}
            <div className="p-3">
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className="text-[10px] font-semibold tracking-wide uppercase px-1.5 py-0.5 rounded bg-[var(--color-orange)]/10 text-[var(--color-orange)]">
                  Open
                </span>
                {event.is_free && (
                  <span className="text-[10px] font-semibold tracking-wide uppercase px-1.5 py-0.5 rounded bg-green-50 text-green-600">
                    Free
                  </span>
                )}
              </div>
              <h3 className="text-sm font-semibold leading-tight line-clamp-2 text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
                {event.title}
              </h3>
              <p className="text-[11px] text-[var(--color-text-muted)] mt-1 truncate">
                {event.venue?.name || "Singapore"}
              </p>
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}
