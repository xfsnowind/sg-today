import { politeFetch } from "../lib/fetch/fetch.js";
import { mapWithConcurrency } from "../lib/fetch/map-with-concurrency.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import {
  parseListedSessions,
  parseMultiSessionNotes,
  parseRecurringSchedule,
} from "../lib/dates/schedule-parser.js";
import { sessionEndIso } from "../lib/occurrences/occurrence-generator.js";
import { attachPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import {
  appendDescriptionExcerpt,
  applyDescribedTimes,
  endWithLastSession,
  eventbriteToEvent,
  hasLocationSignal,
  isLocatedInSingapore,
  isSingaporeEvent,
  listedTimes,
  readTicketClasses,
  selectDescriptionCandidates,
  startsAfterRun,
  toUtc,
  type EventbriteResult,
  type ListedRun,
  type TicketReading,
} from "../lib/handlers/eventbrite.js";
import { recordAnswerCacheFailure } from "../lib/deepseek/answer-cache-failure.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import { cursorCheck } from "../lib/fetch/cursor-check.js";
import {
  reportChosenLimit,
  reportCutShort,
  reportDeadEnd,
  withinBudget,
} from "../lib/health/budget-cap.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import {
  type FetchFailure,
  isRefusal,
  recordSweepFailures,
} from "../lib/health/fetch-failure-stats.js";
import type { ScraperEvent } from "@sg-today/types";

const API_KEY = process.env.EVENTBRITE_API_KEY;
const SEARCH_URL = "https://www.eventbriteapi.com/v3/destination/search/";
const MEDIA_URL = "https://www.eventbriteapi.com/v3/media";
const EVENT_URL = "https://www.eventbriteapi.com/v3/events";

/**
 * A guard, not a sample: the runs from 2026-09-25 to 2026-12-24 had at most 18 descriptions to
 * read (#819). Each costs a DeepSeek call the first time it is read, and one of a free event a
 * request a run.
 */
const MAX_DESC_FETCHES = 50;
/**
 * Confidence the description-enrichment path needs before it applies a
 * DeepSeek answer. Shared by the apply gate, the cache read (a cached answer
 * under it is rejected like a fresh one) and the call-log label (`applyFloor`)
 * — the same three-way agreement sistic's DETAIL_APPLY_CONFIDENCE enforces.
 */
const EVENTBRITE_APPLY_CONFIDENCE = 80;
const PRICE_CONCURRENCY = 5;
const IMAGE_CONCURRENCY = 10;

/**
 * A detail request Eventbrite did not answer: a non-2xx status, or a network
 * error or timeout. `failure` is what the run records (#289). Its url has no
 * `?token=`, which carries the API key, because recorded failures reach the
 * digest email and `scrape_health_snapshots`.
 */
class EventbriteFetchError extends Error {
  constructor(readonly failure: Omit<FetchFailure, "count">) {
    super(`${failure.url}: ${failure.status != null ? `HTTP ${failure.status}` : failure.error}`);
  }
}

/**
 * A detail request answered 2xx with a body that is not JSON or not the shape
 * read from it. The request got through, so this is a structure break, not an
 * access failure: the two need opposite fixes (#289 review).
 */
class EventbriteBodyError extends Error {
  constructor(
    readonly url: string,
    /** The field read from the body, the warning's `selector`. */
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** Whether the API refused the request. It counts what we ask in an hour, and refuses the next one too. */
const isRefused = (err: unknown): boolean =>
  err instanceof EventbriteFetchError && isRefusal(err.failure.status);

/** `err`'s text with the API key scrubbed: undici's message for a url it cannot parse quotes the url, token included. */
function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return API_KEY ? text.replaceAll(API_KEY, "<token>") : text;
}

// The event endpoints have always been asked for JSON. The image endpoint
// keeps politeFetch's default, any type (#364 review).
const ACCEPT_JSON = { headers: { Accept: "application/json" } };

/**
 * GET one detail endpoint and `read` its JSON body. `url` names the request in
 * what is recorded; `requestUrl` is it with the token. Rejects with an
 * EventbriteFetchError when the request fails, and an EventbriteBodyError when
 * the body does not read.
 */
async function fetchDetail<T>(
  url: string,
  requestUrl: string,
  field: string,
  read: (data: any) => T,
  init?: typeof ACCEPT_JSON,
): Promise<T> {
  const fetchFailed = (err: unknown) =>
    new EventbriteFetchError({ source: "eventbrite", url, error: errorText(err) });
  let res: Response;
  try {
    res = await politeFetch(requestUrl, init);
  } catch (err) {
    throw fetchFailed(err);
  }
  if (!res.ok) throw new EventbriteFetchError({ source: "eventbrite", url, status: res.status });
  let data: unknown;
  try {
    data = await res.json();
  } catch (err) {
    // A body that arrived and is not JSON is a SyntaxError. Anything else is
    // the download failing (a timeout, a dropped connection: #364 review), the
    // same network failure as one before the headers.
    if (!(err instanceof SyntaxError)) throw fetchFailed(err);
    throw new EventbriteBodyError(url, field, errorText(err));
  }
  try {
    return read(data);
  } catch (err) {
    throw new EventbriteBodyError(url, field, errorText(err));
  }
}

/** Rejects as `fetchDetail` does. */
export async function fetchImageUrl(imageId: string | number): Promise<string | null> {
  const url = `${MEDIA_URL}/${imageId}/`;
  // Prefer the pre-signed `large` (w=1024) variant. The bare `url` field is
  // the full-resolution original (e.g. 8028×4014, ~6 MB) which blows the
  // image-proxy Photon decoder. imgix signatures cover all params, so we
  // can't downscale `url` ourselves — pick a smaller pre-signed variant.
  return fetchDetail(
    url,
    `${url}?token=${API_KEY}`,
    "image_sizes",
    (data) =>
      data.image_sizes?.large ??
      data.image_sizes?.medium ??
      data.image_sizes?.small ??
      data.url ??
      null,
  );
}

const readDescription = (data: any): string | null => data.description?.text ?? null;

/**
 * Fetch the full plain-text description for an Eventbrite event: null when it
 * has none. Rejects as `fetchDetail` does.
 */
export async function fetchEventbriteDescription(id: string): Promise<string | null> {
  if (!API_KEY) return null;
  const url = `${EVENT_URL}/${id}/`;
  return fetchDetail(
    url,
    `${url}?token=${API_KEY}`,
    "description.text",
    readDescription,
    ACCEPT_JSON,
  );
}

interface EventAnswer {
  /** Null when the answer lists no ticket. */
  tickets: TicketReading | null;
  /** The same text as `fetchEventbriteDescription` gives. Not set when the answer has no such field. */
  description?: string | null;
}

/**
 * Fetch what the tickets of a single Eventbrite event say, its price and
 * whether it is sold out, and the description that comes with them (#827).
 *
 * IMPORTANT: this reads the per-event `/ticket_classes/` endpoint, NOT the
 * `ticket_availability.minimum_ticket_price` field. Why: EB's
 * `minimum_ticket_price` / `maximum_ticket_price` are the **fee-inclusive
 * checkout totals** (cost + EB service fee), regardless of whether the
 * organiser configured `include_fee=false` on the ticket.
 *
 * For example the KOKOMO Beach Club rental event has actual ticket costs
 * of $500–$1200 (what the EB checkout page displays). The
 * `ticket_availability` field reports $524.99–$1258.46 because EB's
 * service fee ($24.99–$58.46) is bundled into those numbers. Reading
 * `ticket_classes[].cost.value` instead gives the user-visible price.
 *
 * The price is null when no usable ticket cost is available, and
 * `{0, 0, SGD, true}` when the API explicitly marks the event free. Rejects as
 * `fetchDetail` does.
 */
async function fetchEventbriteTickets(id: string): Promise<EventAnswer> {
  // The expand stays in the recorded url: it tells this request from the
  // description request for the same event.
  const url = `${EVENT_URL}/${id}/?expand=ticket_classes`;
  // Single event call surfaces both `is_free` (top-level) and the full
  // `ticket_classes` array via expand.
  return fetchDetail(
    url,
    `${url}&token=${API_KEY}`,
    "is_free|ticket_classes",
    (data) => ({
      tickets: readTicketClasses(data),
      ...("description" in data && { description: readDescription(data) }),
    }),
    ACCEPT_JSON,
  );
}

/**
 * Singapore's Who's On First id — the `country` entry in every Singapore
 * result's `locations`, and the place eventbrite.sg's own Singapore search uses.
 *
 * WHY A PLACE SEARCH. `q: "Singapore"` is a keyword, and /destination/search/
 * geolocates the result set by the caller's IP. From a Singapore IP it returns
 * physical Singapore events; from the CI runner (US egress) it returned online
 * webinars and overseas courses — on 2026-12-01 none of 250 results carried a
 * location and all 53 rows it kept were venue-less online events. `places`
 * is an explicit filter that ignores the IP: a US place id sent from a
 * Singapore IP returns only US events.
 */
export const SINGAPORE_PLACE_ID = "85632605";

/**
 * The two searches, run in this order and merged by event id. The keyword
 * search is kept because the place search returns no online events (0 of 250),
 * while `isSingaporeEvent` deliberately keeps online events in the Singapore
 * timezone (2026-10-02).
 */
const SEARCHES: { name: string; fields: Record<string, unknown> }[] = [
  { name: "place", fields: { places: [SINGAPORE_PLACE_ID] } },
  { name: "keyword", fields: { q: "Singapore" } },
];

/**
 * Pages per search, a limit we chose and reach every day (`CHOSEN_LIMITS`). On 2026-12-22 the
 * place search had 1,728 events, 35 pages, and the keyword search the 10,000 that the API counts
 * at most. An event costs up to two more requests, for its image and its price, so the place
 * search alone would take over 3,000 a run, more than the API answers in an hour.
 */
const MAX_PAGES = 5;
const PAGE_SIZE = 50;

interface SearchAnswer {
  events?: {
    results?: EventbriteResult[];
    pagination?: {
      continuation?: string | null;
      /** How many events the search has, on all of its pages. */
      object_count?: number;
    };
  };
}

async function searchEventbrite({
  name,
  fields,
}: (typeof SEARCHES)[number]): Promise<EventbriteResult[]> {
  const out: EventbriteResult[] = [];
  const faultOf = cursorCheck();
  let continuation: string | null = null;
  for (let page = 1; ; page++) {
    const body: Record<string, unknown> = {
      event_search: {
        dates: "current_future",
        page_size: PAGE_SIZE,
        ...fields,
        ...(continuation ? { continuation } : {}),
      },
      // Must be in the body — a URL `?expand=` is ignored by this endpoint.
      "expand.destination_event": ["primary_venue"],
    };

    const res = await politeFetch(`${SEARCH_URL}?token=${API_KEY}&expand=ticket_availability`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) throw new Error(`Eventbrite API error: ${res.status}`);

    const data = (await res.json()) as SearchAnswer;
    const results = data.events?.results ?? [];
    out.push(...results);
    const pagination = data.events?.pagination;
    continuation = pagination?.continuation || null;
    const pages = Math.ceil((pagination?.object_count ?? 0) / PAGE_SIZE);
    const hasMore = continuation !== null || pages > page;
    const walk = {
      source: "eventbrite" as const,
      url: SEARCH_URL,
      read: page,
      // A count that this page denies says nothing.
      total: pages > page ? pages : null,
      of: `the ${name} search`,
    };
    const ids = results.map((r) => String(r.id));
    const fault = faultOf({ ids, hasMore, cursor: continuation });
    if (fault) reportDeadEnd(walk, "events.pagination", fault);
    if (fault || !hasMore) break;
    if (page === MAX_PAGES) {
      reportChosenLimit(walk);
      break;
    }
  }
  return out;
}

export const scrapeEventbrite = defineSource({
  source: "eventbrite",
  listing: "partial",
  collect: collectEventbrite,
});

/** The results of both searches, each event once. */
async function listEventbrite(): Promise<EventbriteResult[]> {
  const results: EventbriteResult[] = [];
  const seenIds = new Set<string>();
  const perSearch: string[] = [];
  for (const search of SEARCHES) {
    const found = await searchEventbrite(search);
    let added = 0;
    for (const eb of found) {
      if (seenIds.has(String(eb.id))) continue;
      seenIds.add(String(eb.id));
      results.push(eb);
      added++;
    }
    perSearch.push(`${search.name} ${found.length} (${added} new)`);
    if (search.name === "place") {
      const located = found.filter(isLocatedInSingapore).length;
      if (located === 0) {
        console.error(
          `[eventbrite] Singapore place search returned ${found.length} result(s), none located in Singapore`,
        );
        recordStructureWarning({
          source: "eventbrite",
          selector: `event_search.places=${SINGAPORE_PLACE_ID}`,
          detail: `the Singapore place search returned ${found.length} result(s), none located in Singapore — physical events are not being found`,
        });
      }
    }
  }
  console.log(`[eventbrite] Searched: ${perSearch.join(", ")}`);
  return results;
}

async function collectEventbrite(): Promise<PartlyCollected> {
  if (!API_KEY) throw new Error("EVENTBRITE_API_KEY is required");

  const results = await listEventbrite();
  const rawEvents: { eb: EventbriteResult; insert: ScraperEvent }[] = [];
  const dropped: string[] = [];
  for (const eb of results) {
    if (!isSingaporeEvent(eb)) {
      dropped.push(`${eb.name ?? eb.id} (${eb.timezone ?? "no tz"})`);
      continue;
    }
    rawEvents.push({ eb, insert: eventbriteToEvent(eb) });
  }

  if (dropped.length > 0) {
    console.log(
      `[eventbrite] Dropped ${dropped.length}/${results.length} non-Singapore results, e.g. ${dropped.slice(0, 3).join("; ")}`,
    );
  }
  if (results.length > 0 && !results.some(hasLocationSignal)) {
    recordStructureWarning({
      source: "eventbrite",
      selector: "locations|primary_venue",
      detail: `none of ${results.length} search results carried a location; the Singapore filter fell back to timezone only`,
    });
  }

  // The image, price and description requests of this run, recorded before the
  // upsert as one sweep per kind (#289): a few timeouts among hundreds are
  // network weather, while one endpoint refused on every request has stopped,
  // however many the other two answered (#364 review). The detail fetchers
  // reject only with an EventbriteFetchError, collected for its kind's sweep,
  // or an EventbriteBodyError, a structure warning.
  const newSweep = () => ({
    failed: [] as Array<Omit<FetchFailure, "count">>,
    requested: 0,
    /** The API refused one, and the rest was not asked for. */
    refused: false,
  });
  const sweeps = { image: newSweep(), price: newSweep(), description: newSweep() };
  const recordDetailError = (sweep: (typeof sweeps)["image"], reason: unknown) => {
    if (reason instanceof EventbriteBodyError) {
      recordStructureWarning({
        source: "eventbrite",
        selector: reason.field,
        detail:
          "an Eventbrite API answer (HTTP 200) did not read: not JSON, or not the shape read from it",
        url: reason.url,
        sample: reason.message,
      });
    } else {
      sweep.failed.push((reason as EventbriteFetchError).failure);
    }
  };

  // Batch fetch images for events missing image_url but having image_id
  const needsImage = rawEvents.flatMap(({ eb: { image_id: imageId }, insert }) =>
    !insert.image_url && imageId ? [{ imageId, insert }] : [],
  );
  if (needsImage.length > 0) {
    console.log(`[eventbrite] Fetching ${needsImage.length} images...`);
    // Events can share an image; the sweep judges pages, not requests.
    sweeps.image.requested = new Set(needsImage.map(({ imageId }) => imageId)).size;
    const images = await mapWithConcurrency(needsImage, IMAGE_CONCURRENCY, ({ imageId }) =>
      fetchImageUrl(imageId),
    );
    images.forEach((image, idx) => {
      if (image instanceof Error) recordDetailError(sweeps.image, image);
      else if (image) needsImage[idx].insert.image_url = image;
    });
  }

  // Per-event price enrichment: search API silently drops ticket_availability
  // even with expand requested, leaving price_min/max null on most paid
  // events. Refetch each paid event with null price via /v3/events/{id}. The two
  // searches return at most 500 events, so this needs no cap of its own: one of
  // 250 left 60 of 310 events without a price on 2026-12-22.
  const needsPrice = rawEvents.filter(({ insert }) => !insert.is_free && insert.price_min == null);
  /** The descriptions that come with a price, which need no request of their own (#827). */
  const descriptions = new Map<ScraperEvent, string | null>();
  if (needsPrice.length > 0) {
    console.log(`[eventbrite] Enriching prices for ${needsPrice.length} paid events...`);
    const sweep = sweeps.price;
    const answers = await mapWithConcurrency(needsPrice, PRICE_CONCURRENCY, async ({ eb }) => {
      if (sweep.refused) return "not asked";
      sweep.requested++;
      return fetchEventbriteTickets(String(eb.id)).catch((err: unknown) => {
        if (isRefused(err)) sweep.refused = true;
        throw err;
      });
    });
    let answered = 0;
    let withSaleStatus = 0;
    answers.forEach((answer, idx) => {
      const { insert } = needsPrice[idx];
      const isAnswer = answer !== "not asked" && !(answer instanceof Error);
      if (answer instanceof Error) recordDetailError(sweep, answer);
      if (isAnswer) answered++;
      if (isAnswer && answer.description !== undefined) {
        descriptions.set(insert, answer.description);
      }
      const tickets = isAnswer ? answer.tickets : null;
      if (tickets === null) {
        // No price was observed, so the row carries no price keys and
        // upsertEvents leaves the stored price alone (it writes only the
        // columns a row carries, #186). A null would clear it. The sold-out
        // state stays as the search gave it, and unknown keeps the stored one.
        delete insert.price_min;
        delete insert.price_max;
        return;
      }
      const { price, soldOut, hasSaleStatus } = tickets;
      if (hasSaleStatus) withSaleStatus++;
      if (soldOut !== null) {
        insert.is_sold_out = soldOut;
        insert.is_sold_out_known = true;
      }
      if (price?.isFree) {
        // Per-event API canonical answer overrides search-API miss.
        insert.is_free = true;
        insert.price_min = null;
        insert.price_max = null;
      } else if (price) {
        insert.price_min = price.min;
        insert.price_max = price.max;
        insert.currency = price.currency;
      }
    });
    // One event without tickets is that event's. Most of them is the API that
    // renamed a field, and then prices and "sold out" stop moving without an error.
    if ((answered - withSaleStatus) * 2 > answered) {
      recordStructureWarning({
        source: "eventbrite",
        selector: "ticket_classes on_sale_status",
        detail:
          `${answered - withSaleStatus} of ${answered} events have no ticket that says whether it ` +
          "is on sale, so the run cannot tell what is sold out, and a price can be of a ticket that is gone",
        url: EVENT_URL,
      });
    }
    if (sweep.refused) {
      reportCutShort({
        source: "eventbrite",
        selector: "event prices",
        detail:
          `read the prices of ${sweep.requested - sweep.failed.length} of ${needsPrice.length} ` +
          "events before the API refused one, so the others keep the price that is stored",
        url: EVENT_URL,
      });
    }
  }

  const allEvents = rawEvents.map(({ insert }) => insert);
  const listedRuns: ListedRun[] = allEvents.map(({ start_time, end_time }) => ({
    start_time,
    end_time,
  }));

  // ── Description-based enrichment ────────────────────────────────────────────
  const candidates = selectDescriptionCandidates(rawEvents);
  const keepTimes = "keep the times that are stored, and a new event has those of the listing";

  try {
    if (candidates.length > 0) {
      const toDescribe = withinBudget(candidates, MAX_DESC_FETCHES, (listed) => ({
        source: "eventbrite",
        selector: "event descriptions (MAX_DESC_FETCHES)",
        detail:
          `read ${MAX_DESC_FETCHES} of ${listed} event descriptions, so the events that start last, ` +
          `from ${sgtDate(candidates[MAX_DESC_FETCHES].event.start_time)} on, ${keepTimes}`,
        url: EVENT_URL,
      }));
      for (const { eb, event } of candidates.slice(toDescribe.length)) {
        event._descriptionUnread = listedTimes(eb);
      }
      console.log(
        `[eventbrite] Fetching descriptions for ${toDescribe.length} events (${candidates.filter((c) => c.reason === "midnight").length} midnight, ${candidates.filter((c) => c.reason === "multi-day").length} multi-day)`,
      );

      // `callDeepSeekWithFailure`, not `callDeepSeek`: the reason there is no
      // answer decides whether it may be remembered (a truncation is a fact about
      // the prompt; a 403 is not).
      const { callDeepSeekWithFailure } = process.env.DEEPSEEK_API_KEY
        ? await import("../lib/deepseek/deepseek.js")
        : { callDeepSeekWithFailure: null };
      const { getCachedDeepSeekDate, putCachedDeepSeekDate } =
        await import("../lib/deepseek/deepseek-cache.js");
      const { answerToCache, classifyCachedDate } =
        await import("../lib/deepseek/deepseek-answer-policy.js");
      const { recordDateCacheHit } = await import("../lib/deepseek/deepseek-stats.js");
      // The digest's date section is fed by this buffer, and NOTHING in this file
      // fed it: `recordDateAutoResolved` had exactly one caller
      // (`lib/autofix/date-backstop.ts`), which eventbrite does not go through. So every
      // date DeepSeek fixed here was invisible — 2026-09-05 printed
      // "Auto-resolved: 6" (all sportshub) while the call log on the same page
      // showed two eventbrite date calls `resolved`, and the live table holds 29
      // eventbrite rows at review_status = auto_resolved. A report whose count
      // contradicts its own call log on the same page teaches the reader to
      // distrust both.
      const { recordDateAutoResolved, recordDateNeedsReview } =
        await import("../lib/autofix/autofix-buffer.js");

      const sweep = sweeps.description;
      /** Undefined when it was not read. After a refusal only the ones that came with a price are. */
      const descriptionOf = async ({ eb, event }: (typeof toDescribe)[number]) => {
        if (descriptions.has(event)) return descriptions.get(event);
        if (sweep.refused) return undefined;
        sweep.requested++;
        return fetchEventbriteDescription(String(eb.id)).catch((err: unknown) => {
          sweep.refused = isRefused(err);
          recordDetailError(sweep, err);
          return undefined;
        });
      };
      let unread = 0;
      for (const candidate of toDescribe) {
        const { eb, event, reason } = candidate;
        const fullDesc = await descriptionOf(candidate);
        if (fullDesc === undefined) {
          event._descriptionUnread = listedTimes(eb);
          unread++;
          continue;
        }
        if (!fullDesc || fullDesc.trim().length < 20) {
          continue; // it has none, or one too short to say when
        }

        // 1. Try schedule parsers first (fast, no API cost)
        let parsedSchedule =
          parseRecurringSchedule(fullDesc, "eventbrite") ??
          parseMultiSessionNotes(fullDesc, undefined, "eventbrite");

        // Where one of them reads something, the dates that the description lists for the
        // whole run take its place: "Sat, 1 Aug" is not every Saturday (#266).
        const { start_date: runStart, end_date: runEnd } = eb;
        if (parsedSchedule && runStart && runEnd && runStart < runEnd) {
          const about = `${event.title}\n${event.description ?? ""}`;
          const listed = parseListedSessions(fullDesc, about, runStart, runEnd);
          if (listed) {
            parsedSchedule = listed.next;
            event._pendingOccurrences = listed.sessions;
          }
        }

        if (parsedSchedule?.start) {
          const apiDate = eb.start_date;
          let baseDate = parsedSchedule.date ?? event.start_time.slice(0, 10);
          if (apiDate && baseDate < apiDate) {
            baseDate = apiDate; // Don't go before the series start
          }
          const start = `${baseDate}T${parsedSchedule.start}:00+08:00`;
          // No session is left, so the event stays as the API gave it, without the
          // excerpt: sessions would be made from that. Dates that the description
          // lists are never after the run, as they end on its last day.
          if (!event._pendingOccurrences && startsAfterRun(event, start)) {
            console.log(
              `[eventbrite] "${event.title.slice(0, 40)}" (${reason}) has no session left: the next is ${start}, its run ends ${event.end_time}`,
            );
            continue;
          }
          applyDescribedTimes(
            event,
            start,
            parsedSchedule.end &&
              sessionEndIso(
                parsedSchedule.endDate ?? baseDate,
                parsedSchedule.start,
                parsedSchedule.end,
              ),
          );
          appendDescriptionExcerpt(event, eb, fullDesc);
          console.log(
            `[eventbrite] Parser enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
          );
          continue;
        }

        // 2. Fall back to DeepSeek with full description
        if (!callDeepSeekWithFailure) {
          // PR 6c — DeepSeek not configured. The cron-driven retry path is
          // gone; applyOccurrenceAutoFix in upsertEvents will pick it up
          // post-upsert if/when the key is set.
          continue;
        }
        try {
          const rawText = `${event.title}. Start: ${event.start_time}, End: ${event.end_time ?? "unknown"}. ${fullDesc.slice(0, 800)}`;

          // Cross-cron answer cache. Skip the HTTP call when we already
          // resolved this exact (source, raw_text) on a prior scrape.
          let cached = null;
          try {
            cached = await getCachedDeepSeekDate("eventbrite", rawText);
          } catch (err) {
            console.warn(
              `[eventbrite] deepseek_date_cache read failed:`,
              err instanceof Error ? err.message : String(err),
            );
            recordAnswerCacheFailure("eventbrite", "date", "read", err);
          }
          // Asked before, and the answer was "this description names no usable
          // time". Skip the call and leave the event as the API gave it — the row
          // exists precisely so that answer stops being re-bought.
          if (classifyCachedDate(cached) === "no-date") {
            recordDateCacheHit("eventbrite");
            console.log(
              `[eventbrite] cache hit (known no-date): "${event.title.slice(0, 40)}" (${reason})`,
            );
            continue;
          }
          if (cached && cached.startTime) {
            recordDateCacheHit("eventbrite");
            // A dated answer under the bar was paid for and rejected once already;
            // the cached copy is rejected the same way, and the event is left as the
            // API gave it — what a fresh one does. Never checked before because no
            // row under 80 had ever been written. The same for one after the run (#581).
            const unused =
              cached.confidence < EVENTBRITE_APPLY_CONFIDENCE
                ? `confidence ${cached.confidence}, below ${EVENTBRITE_APPLY_CONFIDENCE}`
                : startsAfterRun(event, cached.startTime)
                  ? `${cached.startTime} is after the run, which ends ${event.end_time}`
                  : null;
            if (unused) {
              console.log(
                `[eventbrite] cache hit (${unused}): "${event.title.slice(0, 40)}" (${reason})`,
              );
              continue;
            }
            applyDescribedTimes(event, cached.startTime, cached.endTime);
            event.review_status = "auto_resolved";
            appendDescriptionExcerpt(event, eb, fullDesc);
            console.log(
              `[eventbrite] cache hit: "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
            );
            // Reported like any other resolution. A cache-served fix is still a
            // fix — the six sportshub rows in the 2026-09-05 digest were all
            // cache hits, so this matches the convention already in place.
            recordDateAutoResolved({
              title: event.title,
              source: "eventbrite",
              time: event.start_time,
              ruleSaved: false,
            });
            continue;
          }

          // `applyFloor`: a discarded answer reaches no digest section here, so
          // the call-log label is the only report of it and must use this bar.
          const { response: ds, failure } = await callDeepSeekWithFailure("eventbrite", rawText, {
            title: event.title,
            applyFloor: EVENTBRITE_APPLY_CONFIDENCE,
            // `applyDescribedTimes` takes an end of "26:00" for no end (#551).
            keepHoursPastMidnight: ["end_time"],
          });
          let enrichedStart: string | null = null;
          let enrichedEnd: string | null = null;
          const read = ds?.extracted;
          const readStart =
            read?.start_date && read.start_time
              ? `${read.start_date}T${read.start_time}:00+08:00`
              : event.start_time;
          const readEnd =
            read?.end_time && read.end_date ? `${read.end_date}T${read.end_time}:00+08:00` : null;
          const isSure = ds !== null && ds.confidence >= EVENTBRITE_APPLY_CONFIDENCE;
          if (isSure && read?.start_date && !startsAfterRun(event, readStart)) {
            applyDescribedTimes(event, readStart, readEnd);
            event.review_status = "auto_resolved";
            event.deepseek_response = ds as unknown as Record<string, unknown>;
            appendDescriptionExcerpt(event, eb, fullDesc);
            console.log(
              `[eventbrite] DeepSeek enriched "${event.title.slice(0, 40)}" (${reason}) → ${event.start_time}`,
            );

            enrichedStart = event.start_time;
            enrichedEnd = event.end_time ?? null;
            // `ruleSaved: false` is literal, not a placeholder: this path
            // deliberately does no phase-2 rule learning (see the note below).
            recordDateAutoResolved({
              title: event.title,
              source: "eventbrite",
              time: event.start_time,
              ruleSaved: false,
            });

            // NO phase-2 rule learning here — deliberately. This call is not a
            // format-parsing problem, so there is no reusable format to capture:
            //   - candidates are selected for having a midnight / multi-day API
            //     timestamp, i.e. already-known-unreliable;
            //   - `raw_date_text` is "YYYY-MM-DD HH:MM", which date-handler
            //     Layer 0 (`parseISODateTime`) parses BEFORE rules run, so a rule
            //     for that shape is unreachable by construction;
            //   - the signal DeepSeek actually mines is the free-text DESCRIPTION,
            //     which is unique per event.
            // Learning here cost 8-19k tokens per call and produced rules that
            // anchored on the prompt string (title + "Start:" + description) and
            // therefore matched nothing on any later scrape. See
            // tests/lib/inline-rule-learning-text.test.ts.
          } else if (ds && read?.start_date) {
            // PR 6c — DeepSeek returned but confidence too low / missing
            // fields. The cron retry path is gone; applyOccurrenceAutoFix
            // in upsertEvents handles a fresh attempt post-upsert.
            //
            // Not applied, but stored as the answer it was (the bar is applied
            // on the way out of the cache).
            enrichedStart = new Date(readStart).toISOString();
            enrichedEnd = toUtc(readEnd);
            // A sure answer after the run (#581). The call log has it as "resolved",
            // so the digest has to say that it was not used.
            if (isSure) {
              recordDateNeedsReview({
                title: event.title,
                source: "eventbrite",
                rawText: fullDesc,
                confidence: ds.confidence,
              });
            }
          }

          // ONE write for every outcome, `answerToCache` deciding whether there
          // is anything worth keeping. This used to live inside the enrich branch
          // above, so a confident "no usable time in this description" — and a
          // truncation — were re-bought on every scrape forever. 2026-09-05: two
          // such calls, 2,259 tokens, events absent from every digest section.
          //
          // `floor: 0`: this path applies at EVENTBRITE_APPLY_CONFIDENCE, so an
          // answer under it buys nothing, and at the default floor (80) it was
          // never stored either — billed again every scrape. The choice
          // 386a8a8f made for the occurrence backstop and 470d8199 for sistic.
          // The "eventbrite" key cannot meet auto-fix.ts (which applies from 70):
          // this one is title + API times + description, auto-fix's is the bare
          // `raw_date_text`.
          const row = answerToCache({
            response: ds,
            failure,
            startTime: enrichedStart,
            endTime: enrichedEnd,
            floor: 0,
          });
          if (row) {
            try {
              await putCachedDeepSeekDate("eventbrite", rawText, row);
            } catch (err) {
              console.warn(
                `[eventbrite] deepseek_date_cache write failed:`,
                err instanceof Error ? err.message : String(err),
              );
              recordAnswerCacheFailure("eventbrite", "date", "write", err);
            }
          }
        } catch (err) {
          // Not a network failure or a timeout: `callDeepSeekWithFailure` returns
          // those, and the cache calls catch their own. Whatever throws here is
          // unexpected (a malformed answer's `new Date(...).toISOString()` did,
          // #285), so it is logged and in the digest (#713), not swallowed.
          const message = err instanceof Error ? err.message : String(err);
          console.warn(
            `[eventbrite] DeepSeek enrichment failed for "${event.title.slice(0, 40)}":`,
            message,
          );
          recordStructureWarning({
            source: "eventbrite",
            selector: "description date backstop",
            detail:
              "the DeepSeek step for a description threw — the event keeps the listing's time this run",
            sample: message,
            kind: "database",
          });
        }
      }
      if (sweep.refused) {
        reportCutShort({
          source: "eventbrite",
          selector: "event descriptions",
          detail:
            `read ${toDescribe.length - unread} of ${toDescribe.length} event descriptions ` +
            `before the API refused one, so the others ${keepTimes}`,
          url: EVENT_URL,
        });
      }
    }
  } finally {
    // Here, not after the loop: code in it outside the DeepSeek try can throw,
    // and the image and price failures collected above must still be recorded.
    for (const { failed, requested, refused } of Object.values(sweeps))
      recordSweepFailures(failed, requested, { fewEscalate: refused });
  }

  // Generate occurrences for recurring events
  for (const [i, event] of allEvents.entries()) {
    if (event._pendingOccurrences) {
      // Its description lists them. `raw_date_text` has the first 120 characters of that.
      event.is_recurring = true;
      event.recurrence_pattern = event.raw_date_text ?? "";
    } else {
      attachPendingOccurrences(event);
    }
    endWithLastSession(event, listedRuns[i]);
  }

  return { events: allEvents };
}
