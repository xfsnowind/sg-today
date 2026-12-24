import {
  type EventbriteCleanup,
  pruneCancelledEventbriteEvents,
  purgePastEventbriteEvents,
} from "../store/cleanup-eventbrite.js";

/** The cleanup of Eventbrite's stored rows, once every source has settled, as the digest reports it. */
export async function runPostScrape(): Promise<EventbriteCleanup> {
  // Eventbrite ToS §3.1: must purge past-event data on each refresh. This ran
  // in the fast group before the merge; it must still run exactly once per
  // scrape, and before the digest so its counts and database errors reach the
  // email (#116).
  const purge = await purgePastEventbriteEvents();
  // Soft-cancel rows whose public Eventbrite URL now 404s (organizer deleted
  // or unlisted the event between scrapes — search API silently drops them).
  const sweep = await pruneCancelledEventbriteEvents();
  if (sweep.cancelled > 0) {
    console.log(`[eventbrite-cleanup] Cancelled ${sweep.cancelled}/${sweep.checked} stale URLs`);
  }
  return {
    deleted: purge.deleted,
    checked: sweep.checked,
    cancelled: sweep.cancelled,
    failures: [...purge.failures, ...sweep.failures],
  };
}
