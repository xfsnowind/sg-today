/**
 * The description that a onePA event is stored with, written and read in one place:
 *
 *   📍 Westwood Bowl (The Frontier CC) — Come and bowl. (The Frontier CC)
 *   📍 Studio A (Tampines CC)                                an event without a text
 *   Come and bowl. (The Frontier CC)                         a text stored before #853
 *
 * The place is for the reader, and the event card shows it. The brackets at the end name the
 * community that runs the event. Everything that reads the text for what the event is, or for
 * who runs it, takes the place off first (`withoutPlace`).
 */

/** Without the place in front, as `nlb.ts` counts it. */
const MAX_LENGTH = 500;

/** `club` runs the event, and `venue` is often only a room of its house ("Studio A"). */
export interface OnepaPlace {
  club: string;
  venue: string;
}

/**
 * Where an event is held. The club that runs it can hold it elsewhere: a light-up bus tour of
 * Tampines West CC starts in Orchard Rd. A venue can be only "-".
 */
function placeOf({ club, venue }: OnepaPlace): string {
  if (!/[\p{L}\d]/u.test(venue)) return club;
  if (!club) return venue;
  return venue.toLowerCase().includes(club.toLowerCase()) ? venue : `${venue} (${club})`;
}

/** A text that is too long is cut in front of the club. */
export function describeOnepa(text: string, where: OnepaPlace): string | null {
  const place = placeOf(where);
  if (!text) return place ? `📍 ${place}` : null;
  if (!place) return text.slice(0, MAX_LENGTH);
  const end = ` (${where.club || where.venue})`;
  return `📍 ${place} — ${text.slice(0, MAX_LENGTH - end.length)}${end}`;
}

/**
 * The description of an event of any source, and of a onePA event only its text and its
 * community: a yoga class in a "Dance Studio" is no dance event. One that is only a place
 * stays as it is.
 */
export function withoutPlace(event: { source: string; description?: string | null }): string {
  const description = event.description ?? "";
  return event.source === "onepa" ? description.replace(/^📍[^—]*— /u, "") : description;
}
