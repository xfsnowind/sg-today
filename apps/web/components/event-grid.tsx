import type { Event } from "@sg-today/types";
import { EventCard } from "./event-card";

interface EventGridProps {
  events: Event[];
}

export function EventGrid({ events }: EventGridProps) {
  return (
    <div className="grid grid-cols-2 min-[641px]:grid-cols-3 min-[961px]:grid-cols-5 gap-3.5">
      {events.map((event) => (
        <EventCard key={event.id} event={event} />
      ))}
    </div>
  );
}
