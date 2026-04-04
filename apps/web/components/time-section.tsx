"use client";

import { useState } from "react";
import type { Event } from "@sg-today/types";
import { TIME_SECTIONS } from "@sg-today/types";
import { EventGrid } from "./event-grid";

const CARDS_PER_ROW = 15; // 3 rows of 5 cards

function getSingaporeHour(dateStr: string): number {
  const date = new Date(dateStr);
  return parseInt(
    date.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Asia/Singapore" }),
    10,
  );
}

function CollapsibleSection({
  icon,
  label,
  events,
}: {
  icon: string;
  label: string;
  events: Event[];
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleEvents = expanded ? events : events.slice(0, CARDS_PER_ROW);
  const hasMore = events.length > CARDS_PER_ROW;

  return (
    <div>
      <h2 className="font-[family-name:var(--font-display)] font-bold text-lg mb-4 text-[var(--color-text-primary)]">
        {icon} {label}
        <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
          {events.length} event{events.length !== 1 ? "s" : ""}
        </span>
      </h2>
      <EventGrid events={visibleEvents} />
      {hasMore && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="mt-3 text-sm font-medium text-[var(--color-orange)] hover:underline cursor-pointer"
        >
          {expanded
            ? "Show less"
            : `Show all ${events.length} events ↓`}
        </button>
      )}
    </div>
  );
}

export function TimeSections({ events }: { events: Event[] }) {
  const sections = TIME_SECTIONS.map((section) => {
    const sectionEvents = events.filter((e) => {
      const hour = getSingaporeHour(e.start_time);
      return hour >= section.startHour && hour < section.endHour;
    });
    return { ...section, events: sectionEvents };
  }).filter((s) => s.events.length > 0);

  if (sections.length === 0) return null;

  return (
    <div className="flex flex-col gap-8">
      {sections.map((section) => (
        <CollapsibleSection
          key={section.id}
          icon={section.icon}
          label={section.label}
          events={section.events}
        />
      ))}
    </div>
  );
}
