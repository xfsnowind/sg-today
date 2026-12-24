import { CATEGORIES, isEventOver, type Event } from "@sg-today/types";
import { concertBadge, type ConcertBadgeKey } from "./concert-badge";
import { isNew } from "./events/display";
import { prettySourceName } from "./source-utils";

// What an event card shows, without its state and markup.

/** "this-week" is left out: the card prints the date, so it would repeat it. */
export type CardBadge = "ended" | "new" | Exclude<ConcertBadgeKey, "this-week">;

/**
 * The badge on the card's picture. The first match wins:
 *
 * 1. Ended, when the caller asks for it (`EventCard`'s `markEnded`). A finished
 *    event cannot be bought either way, so it beats sold out.
 * 2. Sold out.
 * 3. A ticket release (#61), for a concert only: the card renders every
 *    category, and on an exhibition or a fun run it would be nonsense. It beats
 *    New, because "tickets open Thursday" is something to act on.
 * 4. New.
 */
export function cardBadge(event: Event, now: Date, markEnded: boolean): CardBadge | null {
  if (markEnded && isEventOver(event, now.getTime())) return "ended";
  if (event.is_sold_out) return "sold-out";
  const release = event.category.includes("music") ? concertBadge(event, now) : null;
  if (release !== null && release !== "this-week") return release;
  return isNew(event.created_at, now.getTime()) ? "new" : null;
}

/**
 * Where the event is: its venue, or the place its description opens with
 * ("📍 Marina Bay Sands — Great show"). With neither, the source stands in. A
 * bare "Singapore" told the reader nothing (audit #89).
 */
export function venueLine(event: Event): { kind: "venue" | "source"; name: string } {
  const venue =
    event.venue?.name ||
    (event.description?.startsWith("📍") &&
      event.description.split("—")[0].replace("📍", "").trim());
  return venue
    ? { kind: "venue", name: venue }
    : { kind: "source", name: prettySourceName(event.source) };
}

const CATEGORY_LABEL = new Map<string, string>(
  CATEGORIES.map(({ id, icon, label }) => [id, `${icon} ${label}`]),
);

/**
 * The first three categories, named as the home page's tabs are (audit #114).
 * Never "free": the hero counts the free events, and the cards do not repeat it.
 */
export function categoryChips(event: Event): { id: string; label: string }[] {
  return event.category
    .filter((id) => id !== "free")
    .slice(0, 3)
    .map((id) => ({ id, label: CATEGORY_LABEL.get(id) ?? id }));
}
