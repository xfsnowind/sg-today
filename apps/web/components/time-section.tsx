import type { Event } from "@sg-today/types";
import { TIME_SECTIONS } from "@sg-today/types";
import { EventGrid } from "./event-grid";

function getSingaporeHour(dateStr: string): number {
  const date = new Date(dateStr);
  return parseInt(
    date.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Asia/Singapore" }),
    10,
  );
}

interface TimeSectionsProps {
  events: Event[];
}

export function TimeSections({ events }: TimeSectionsProps) {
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
        <div key={section.id}>
          <h2 className="font-[family-name:var(--font-display)] font-bold text-lg mb-4 text-[var(--color-text-primary)]">
            {section.icon} {section.label}
            <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
              {section.events.length} event{section.events.length !== 1 ? "s" : ""}
            </span>
          </h2>
          <EventGrid events={section.events} />
        </div>
      ))}
    </div>
  );
}
