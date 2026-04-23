"use client";

import { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getOpenStatus } from "@/lib/museum-hours";
import { NO_TIME_SOURCES, isMidnightUtc } from "@/lib/event-utils";

export function OpenToday({ events, mockNow }: { events: Event[]; mockNow?: Date }) {
  const [tick, setTick] = useState(0);

  // Re-render every 10 minutes to update open/closed status
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 600000);
    return () => clearInterval(interval);
  }, []);

  const { sorted, openCount } = useMemo(() => {
    // Filter to events without specific times (all-day / exhibition type)
    const allDayEvents = events.filter(
      (e) =>
        isMidnightUtc(e.start_time) && (NO_TIME_SOURCES.has(e.source) || e.source === "sistic"),
    );

    // Add open status to each event
    const withStatus = allDayEvents.map((e) => ({
      event: e,
      status: getOpenStatus(e.title, e.source_url, e.description, mockNow),
    }));

    // Show open/closing_soon first, then closed
    const s = [...withStatus].sort((a, b) => {
      const order = { open: 0, closing_soon: 1, closed: 2 };
      return order[a.status] - order[b.status];
    });

    return { sorted: s, openCount: s.filter((x) => x.status !== "closed").length };
  }, [events, tick]);

  if (sorted.length === 0) return null;

  return (
    <section className="mb-10" aria-label="Exhibitions and Attractions">
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
          <span className="mr-2">🏛️</span>
          Exhibitions & Attractions
          <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
            {openCount > 0 ? `${openCount} open now` : "All closed now"}
          </span>
        </h2>
        <span className="text-xs text-[var(--color-text-muted)]">Visit during opening hours</span>
      </div>

      <div className="flex gap-3 overflow-x-auto scrollbar-none pb-2 -mx-2 px-2">
        {sorted.slice(0, 12).map(({ event, status }) => (
          <a
            key={event.id}
            href={event.source_url || event.ticket_url || "#"}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackEvent("exhibition_card_click", {
                event_title: event.title,
                event_source: event.source,
                is_free: event.is_free,
                open_status: status,
              })
            }
            className={`group shrink-0 w-[200px] sm:w-[220px] rounded-xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-md transition-shadow ${status === "closed" ? "opacity-50" : ""}`}
          >
            {/* Image */}
            <div className="aspect-[4/3] bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)] overflow-hidden relative">
              {event.image_url ? (
                <Image
                  src={event.image_url}
                  alt={event.title}
                  fill
                  sizes="(max-width: 640px) 200px, 220px"
                  className="object-cover group-hover:scale-105 transition-transform motion-reduce:transition-none duration-300"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-3xl opacity-20">
                  🎨
                </div>
              )}
              {status === "closed" && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                  <span className="text-white text-xs font-semibold px-2 py-1 rounded bg-black/50">
                    Closed now
                  </span>
                </div>
              )}
            </div>

            {/* Info */}
            <div className="p-3">
              <div className="flex items-center gap-1.5 mb-1.5">
                {status === "open" && (
                  <span className="text-[10px] font-semibold tracking-wide uppercase px-1.5 py-0.5 rounded bg-green-50 text-green-600 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse motion-reduce:animate-none" />
                    Open
                  </span>
                )}
                {status === "closing_soon" && (
                  <span className="text-[10px] font-semibold tracking-wide uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-600">
                    Closing soon
                  </span>
                )}
                {status === "closed" && (
                  <span className="text-[10px] font-semibold tracking-wide uppercase px-1.5 py-0.5 rounded bg-gray-100 text-gray-400">
                    Closed
                  </span>
                )}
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
