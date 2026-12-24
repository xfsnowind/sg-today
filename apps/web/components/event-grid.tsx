import type { DateView, Event } from "@sg-today/types";
import { EventCard } from "./event-card";

export function EventGrid({
  events,
  dateFilter,
  priorityCount = 0,
  markEnded = false,
}: {
  events: Event[];
  dateFilter?: DateView;
  priorityCount?: number;
  /** Grey + badge cards that are already over — see EventCard's `markEnded`. */
  markEnded?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 min-[768px]:grid-cols-2 gap-1">
      {events.map((event, i) => (
        <EventCard
          // One row per session: an event with two sessions here has two cards.
          key={`${event.id} ${event.start_time}`}
          event={event}
          dateFilter={dateFilter}
          priority={i < priorityCount}
          markEnded={markEnded}
        />
      ))}
    </div>
  );
}
