import type { Event } from "@sg-today/types";
import { EventCard } from "./event-card";

export function EventGrid({ events }: { events: Event[] }) {
  return (
    <div className="grid grid-cols-2 min-[640px]:grid-cols-3 min-[960px]:grid-cols-4 gap-5">
      {events.map((event) => (
        <EventCard key={event.id} event={event} />
      ))}
    </div>
  );
}
