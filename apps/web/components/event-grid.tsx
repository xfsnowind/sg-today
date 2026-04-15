import type { Event } from "@sg-today/types";
import { EventCard } from "./event-card";

export function EventGrid({ events, dateFilter }: { events: Event[]; dateFilter?: string }) {
  return (
    <div className="grid grid-cols-1 min-[768px]:grid-cols-2 gap-1">
      {events.map((event) => (
        <EventCard key={event.id} event={event} dateFilter={dateFilter} />
      ))}
    </div>
  );
}
