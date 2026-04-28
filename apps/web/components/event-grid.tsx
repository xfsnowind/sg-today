import type { Event } from "@sg-today/types";
import { EventCard } from "./event-card";

export function EventGrid({
  events,
  dateFilter,
  priorityCount = 0,
}: {
  events: Event[];
  dateFilter?: string;
  priorityCount?: number;
}) {
  return (
    <div className="grid grid-cols-1 min-[768px]:grid-cols-2 gap-1">
      {events.map((event, i) => (
        <EventCard
          key={event.id}
          event={event}
          dateFilter={dateFilter}
          priority={i < priorityCount}
        />
      ))}
    </div>
  );
}
