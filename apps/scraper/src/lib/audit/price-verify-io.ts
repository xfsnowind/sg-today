/** Gets the page or the API answer that `price-verify.ts` reads a price from. */
import { politeFetch } from "../fetch/fetch.js";
import {
  HTML_OBSERVERS,
  observeEventbriteApi,
  observeGenericHtml,
  type EventRow,
  type EventbriteEventJson,
  type Observed,
} from "./price-verify.js";

const FETCH_TIMEOUT_MS = 10_000;

const responseCache = new Map<string, string | null>();

/** A page's HTML, asked for once per run. Null when it cannot be fetched. */
async function fetchTextCached(url: string): Promise<string | null> {
  if (responseCache.has(url)) return responseCache.get(url)!;
  let text: string | null = null;
  try {
    const res = await politeFetch(url, {
      acceptHtml: true,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) text = await res.text();
  } catch {
    // Unreachable, like a refused page: the caller gets null.
  }
  responseCache.set(url, text);
  return text;
}

async function fetchEventbriteEvent(
  eventId: string,
  apiKey: string,
): Promise<EventbriteEventJson | null> {
  // ticket_classes first, ticket_availability only as its fallback: see
  // `observeEventbriteApi`.
  const url = `https://www.eventbriteapi.com/v3/events/${encodeURIComponent(
    eventId,
  )}/?expand=ticket_classes,ticket_availability`;
  try {
    const res = await politeFetch(url, {
      acceptJson: true,
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return res.ok ? ((await res.json()) as EventbriteEventJson) : null;
  } catch {
    return null;
  }
}

/**
 * What the live event says about its price: the Eventbrite API where it
 * answers, else the event page. Null when neither can be had.
 */
export async function observeEvent(event: EventRow): Promise<Observed | null> {
  const apiKey = process.env.EVENTBRITE_API_KEY;
  if (event.source === "eventbrite" && apiKey && event.source_id) {
    const data = await fetchEventbriteEvent(event.source_id, apiKey);
    const observed = data && observeEventbriteApi(data);
    if (observed) return observed;
  }
  if (!event.source_url) return null;
  const html = await fetchTextCached(event.source_url);
  if (!html) return null;
  return (HTML_OBSERVERS[event.source] ?? observeGenericHtml)(html);
}
