"use client";

import { useState, useMemo } from "react";
import type { Event } from "@sg-today/types";
import { TIME_SECTIONS } from "@sg-today/types";
import { EventGrid } from "./event-grid";
import { NO_TIME_SOURCES, isMidnightUtc, getSingaporeHour } from "@/lib/event-utils";

const DEFAULT_VISIBLE = 10; // 5 rows of 2 columns

function CollapsibleSection({
  icon,
  label,
  events,
  isPast,
  dateFilter,
}: {
  icon: string;
  label: string;
  events: Event[];
  isPast: boolean;
  dateFilter?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  // Sort: active events first, sold out events at the bottom
  const sorted = useMemo(
    () =>
      [...events].sort((a, b) => {
        if (a.is_sold_out !== b.is_sold_out) return a.is_sold_out ? 1 : -1;
        return 0;
      }),
    [events],
  );
  const visible = expanded ? sorted : sorted.slice(0, DEFAULT_VISIBLE);
  const hasMore = events.length > DEFAULT_VISIBLE;

  return (
    <section className={isPast ? "opacity-60" : ""} aria-label={label}>
      {/* Section header */}
      <div className="flex items-baseline justify-between mb-6">
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-2xl sm:text-3xl tracking-tight text-[var(--color-text-primary)]">
          <span className="mr-2">{icon}</span>
          {label}
          <span className="ml-3 text-base font-normal text-[var(--color-text-muted)]">
            {events.length}
          </span>
          {isPast && (
            <span className="ml-3 text-xs font-medium px-2.5 py-1 rounded-full bg-gray-100 text-[var(--color-text-muted)] align-middle">
              Ended
            </span>
          )}
        </h2>
        {hasMore && (
          <button
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            className="text-sm font-medium text-[var(--color-orange)] hover:text-[var(--color-orange-light)] transition-colors cursor-pointer"
          >
            {expanded ? "Show less" : `View all ${events.length} →`}
          </button>
        )}
      </div>
      <EventGrid events={visible} dateFilter={dateFilter} />
    </section>
  );
}

/** Whether a section should show "Ended" badge — only for today's events */
export function isSectionEnded(
  dateFilter: string,
  sectionEndHour: number,
  currentHour: number,
): boolean {
  return dateFilter === "today" && sectionEndHour <= currentHour;
}

function getCurrentSGTHour(): number {
  return parseInt(
    new Date().toLocaleString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Singapore",
    }),
    10,
  );
}

export function TimeSections({
  events,
  dateFilter = "today",
}: {
  events: Event[];
  dateFilter?: string;
}) {
  const currentHour = getCurrentSGTHour();
  // Only show "Ended" badges for today's events — future dates can't have ended sections
  const showEnded = dateFilter === "today";

  const sections = useMemo(() => {
    // Exclude no-time events (they go in OpenToday section)
    const timedEvents = events.filter(
      (e) =>
        !(isMidnightUtc(e.start_time) && (NO_TIME_SOURCES.has(e.source) || e.source === "sistic")),
    );

    const result = TIME_SECTIONS.map((section) => {
      const sectionEvents = timedEvents.filter((e) => {
        const hour = getSingaporeHour(e.start_time);
        return hour >= section.startHour && hour < section.endHour;
      });
      return { ...section, events: sectionEvents };
    }).filter((s) => s.events.length > 0);

    // Sort sections: current/upcoming time periods first, past periods last
    // Only sort by past/current for today's events
    if (showEnded) {
      result.sort((a, b) => {
        const aIsPast = a.endHour <= currentHour;
        const bIsPast = b.endHour <= currentHour;
        if (aIsPast !== bIsPast) return aIsPast ? 1 : -1;
        return a.startHour - b.startHour;
      });
    }

    return result;
  }, [events, currentHour, showEnded]);

  if (sections.length === 0) return null;

  return (
    <div className="flex flex-col gap-14">
      {sections.map((section) => (
        <CollapsibleSection
          key={section.id}
          icon={section.icon}
          label={section.label}
          events={section.events}
          isPast={isSectionEnded(dateFilter, section.endHour, currentHour)}
          dateFilter={dateFilter}
        />
      ))}
    </div>
  );
}
