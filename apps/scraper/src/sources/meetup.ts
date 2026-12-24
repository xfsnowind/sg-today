import { politeFetch } from "../lib/fetch/fetch.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { attachPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import { extractMeetupPriceFromText } from "../lib/handlers/meetup-price.js";
import { overrideFromDetailJsonLd } from "../lib/jsonld/detail-override.js";
import { isRefusal } from "../lib/health/fetch-failure-stats.js";
import {
  reportChosenLimit,
  reportCutShort,
  reportDeadEnd,
  reportPageFailed,
} from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { cursorCheck } from "../lib/fetch/cursor-check.js";
import { pauseBetweenPages } from "../lib/fetch/page-pause.js";
import { truncateWellFormed } from "../lib/store/well-formed-text.js";
import type { ScraperEvent } from "@sg-today/types";

// www.meetup.com/gql2 answers every anonymous POST with a Fastly 403 (empty
// body) since 2026-11-28 — reproduced from a residential IP too, so it is not a
// CI egress block. api.meetup.com/gql-ext serves the same `recommendedEvents`
// query anonymously, with the same numeric event ids (so `source_id` carries
// over and no rows are orphaned). Its schema differs: Event.going does not
// exist (use `rsvps`), and requesting it fails validation for the whole query.
const GQL_ENDPOINT = "https://api.meetup.com/gql-ext";
/**
 * A limit we chose and reach every day (`CHOSEN_LIMITS`). On 2026-12-24 the listing had 563
 * events on about 29 pages: 386 in Singapore and 177 online, nearly all of them held abroad. The
 * first 5 pages held 83 and 15 of these, the first 15 hold 248 and 34. With 15 pages, meetup would
 * have 45 of the 90 cards that the home page shows first over three days, instead of 21 (#812
 * review), so the owner decides that.
 */
const MAX_PAGES = 5;
/** The site does not say how many pages there are. */
const PAGES_COUNTED = "about 29";
const PAGE_SIZE = 20;

// JSON-LD enrichment cap for online events (timezone correction): detail
// pages read per run, failed ones included. Meetup detail pages rate-limit
// aggressively; 50 fetches keeps us well below.
const ONLINE_TZ_FETCH_LIMIT = 50;

const RECOMMENDED_EVENTS_QUERY = `
  query ($filter: RecommendedEventsFilter!, $first: Int, $after: String) {
    recommendedEvents(filter: $filter, first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id
          title
          description
          dateTime
          endTime
          eventUrl
          eventType
          rsvps { totalCount }
          group { name urlname }
          venue { name address city country }
          feeSettings { amount currency }
          featuredEventPhoto {
            id
            baseUrl
          }
        }
      }
    }
  }
`;

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface MeetupEventNode {
  id: string;
  title: string;
  description?: string | null;
  dateTime: string;
  endTime?: string | null;
  eventUrl: string;
  eventType?: string | null;
  rsvps?: { totalCount: number } | null;
  group?: { name: string; urlname: string } | null;
  venue?: { name?: string; address?: string; city?: string; country?: string } | null;
  feeSettings?: { amount?: number | null; currency?: string | null } | null;
  // imageUrl field removed - not in the GraphQL schema
  featuredEventPhoto?: { id: string; baseUrl: string } | null;
}

interface GqlResponse {
  data?: {
    recommendedEvents?: {
      pageInfo: PageInfo;
      edges: Array<{ node: MeetupEventNode }>;
    };
  };
  errors?: Array<{ message: string }>;
}

/** A page of the listing that the site did not give. */
class MeetupPageError extends Error {
  constructor(readonly status: number) {
    super(`Meetup gql-ext fetch error: ${status}`);
  }
}

async function fetchPage(
  after: string | null,
): Promise<{ nodes: MeetupEventNode[]; pageInfo: PageInfo }> {
  const body = JSON.stringify({
    query: RECOMMENDED_EVENTS_QUERY,
    variables: {
      filter: { lat: 1.3521, lon: 103.8198, city: "Singapore", country: "sg" },
      first: PAGE_SIZE,
      after,
    },
  });

  const res = await politeFetch(GQL_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  if (!res.ok) throw new MeetupPageError(res.status);

  const json: GqlResponse = await res.json();

  if (json.errors?.length) {
    throw new Error(`Meetup gql-ext errors: ${json.errors.map((e) => e.message).join(", ")}`);
  }

  const payload = json.data?.recommendedEvents;
  if (!payload) throw new Error("Meetup gql-ext: missing recommendedEvents in response");

  const nodes = payload.edges.map((edge) => edge.node);
  return { nodes, pageInfo: payload.pageInfo };
}

export function buildImageUrl(node: MeetupEventNode): string | null {
  // imageUrl field not available in the GraphQL schema, use featuredEventPhoto only
  const photo = node.featuredEventPhoto;
  if (!photo?.baseUrl || !photo?.id) return null;
  return `${photo.baseUrl.replace(/\/$/, "")}/${photo.id}/676x380.webp`;
}

export function normalizeEvent(node: MeetupEventNode): ScraperEvent {
  const feeAmount = node.feeSettings?.amount ?? null;
  const feeCurrency = node.feeSettings?.currency ?? null;
  const rawDescription = node.description ? String(node.description) : null;
  // Surrogate-safe: a mid-emoji cut fails the whole batch upsert (317218999).
  const description = rawDescription ? truncateWellFormed(rawDescription, 500) : null;

  let isFree = feeAmount == null || feeAmount === 0;
  let priceMin = feeAmount;
  let priceMax = feeAmount;
  let currency = feeCurrency ?? "SGD";

  // feeSettings is null for the vast majority of paid meetup events. When
  // we have no structured price, fall back to description-prose extraction.
  // Use the full raw description (not the 500-char truncated one) so prices
  // buried below the cut-off still get caught.
  if (priceMin == null && rawDescription) {
    const fromText = extractMeetupPriceFromText(rawDescription);
    if (fromText && !fromText.isFree && fromText.max > 0) {
      priceMin = fromText.min;
      priceMax = fromText.max;
      currency = fromText.currency;
      isFree = false;
    } else if (fromText?.isFree) {
      isFree = true;
    }
  }

  const insert: ScraperEvent = {
    title: node.title ?? "Untitled",
    description,
    start_time: node.dateTime ?? new Date().toISOString(),
    end_time: node.endTime ?? null,
    price_min: priceMin,
    price_max: priceMax,
    currency,
    is_free: isFree,
    is_sold_out: false,
    ticket_url: node.eventUrl ?? null,
    image_url: buildImageUrl(node),
    source: "meetup",
    source_id: String(node.id),
    source_url: node.eventUrl ?? null,
    raw_date_text: node.dateTime ?? null,
  };

  // Tag online events so enrichOnlineEventTimezones can find them later.
  // We strip this marker manually before upsertEvents (see scrapeMeetup).
  if (isOnlineEvent(node)) {
    (insert as ScraperEvent & { _meetupOnline?: boolean })._meetupOnline = true;
  }

  return insert;
}

/** True when an event's eventType signals an online (non-physical) event. */
function isOnlineEvent(node: MeetupEventNode): boolean {
  const t = (node.eventType ?? "").toUpperCase();
  return t === "ONLINE" || t === "VIRTUAL";
}

/**
 * Take the times of an online event's own page, whose JSON-LD has the host's
 * true offset, where they differ from the GraphQL value.
 *
 * The old gql2 `recommendedEvents` feed always stamped `dateTime` with +08:00
 * (the caller's filter timezone) wherever the host was, so an event in Bangkok
 * (+07:00) or India (+05:30) was off by `8 - actualOffset` hours. gql-ext
 * (since 2026-11-30) was measured carrying the host's real offset (+07:00 /
 * +05:30 / +10:00 on 9 of 97 events), so this is now a backstop.
 */
export async function enrichOnlineEventTimezones(
  events: ScraperEvent[],
  fetchFn?: typeof fetch,
): Promise<number> {
  // _meetupOnline is a transient marker set during normalizeEvent. We can't
  // re-derive eventType from the ScraperEvent shape, so the scrapeMeetup
  // pipeline tags online events on the way in.
  const online = events.filter(
    (ev) => (ev as ScraperEvent & { _meetupOnline?: boolean })._meetupOnline,
  );
  const { asked, failed, corrected } = await overrideFromDetailJsonLd(
    online,
    {
      source: "meetup",
      url: GQL_ENDPOINT,
      cap: ONLINE_TZ_FETCH_LIMIT,
      overCap: (listed) => ({
        selector: "online event detail pages (ONLINE_TZ_FETCH_LIMIT)",
        detail:
          `${listed} online event pages to read but the fetch budget is ` +
          `${ONLINE_TZ_FETCH_LIMIT} — ${listed - ONLINE_TZ_FETCH_LIMIT} not read this run, ` +
          "so their timezones are not checked",
      }),
      cutShort: (read, why) => ({
        selector: "online event detail pages",
        detail:
          `read ${read} online event pages before ${why}, so the timezones of the rest are not ` +
          "checked this run",
      }),
    },
    fetchFn,
  );
  if (asked > 0) {
    const unread = failed > 0 ? ` (${failed} failed to load)` : "";
    console.log(
      `[meetup] Re-fetched ${asked} online events${unread}; corrected ${corrected} timezones`,
    );
  }
  return corrected;
}

/** The events of the listing, up to `MAX_PAGES`, and whether the site refused one of its pages. */
async function fetchAllEvents(): Promise<{ nodes: MeetupEventNode[]; refused: boolean }> {
  const allNodes: MeetupEventNode[] = [];
  const faultOf = cursorCheck();
  let after: string | null = null;

  for (let page = 1; ; page++) {
    const walk = { source: "meetup" as const, url: GQL_ENDPOINT, read: page, total: null };
    let listing: Awaited<ReturnType<typeof fetchPage>>;
    try {
      listing = await fetchPage(after);
    } catch (err) {
      // Without a page there is nothing to keep, and the failed run says it all.
      if (page === 1) throw err;
      const status = err instanceof MeetupPageError ? err.status : undefined;
      const error = err instanceof Error ? err.message : String(err);
      recordListingFailure({
        source: "meetup",
        url: GQL_ENDPOINT,
        ...(status ? { status } : { error }),
      });
      reportPageFailed({ ...walk, read: page - 1 });
      return { nodes: allNodes, refused: isRefusal(status) };
    }
    const { nodes, pageInfo } = listing;
    allNodes.push(...nodes);
    console.log(
      `[meetup] Page ${page}: fetched ${nodes.length} events (total so far: ${allNodes.length})`,
    );

    const { hasNextPage: hasMore, endCursor: cursor } = pageInfo;
    const fault = faultOf({ ids: nodes.map((n) => String(n.id)), hasMore, cursor });
    if (fault) reportDeadEnd(walk, "recommendedEvents.pageInfo", fault);
    if (fault || !hasMore) break;
    if (page === MAX_PAGES) {
      reportChosenLimit({ ...walk, total: PAGES_COUNTED });
      break;
    }
    after = cursor;
    await pauseBetweenPages();
  }

  return { nodes: allNodes, refused: false };
}

export const scrapeMeetup = defineSource({
  source: "meetup",
  listing: "partial",
  collect: collectMeetup,
});

async function collectMeetup(): Promise<PartlyCollected> {
  const { nodes: rawNodes, refused } = await fetchAllEvents();
  console.log(`[meetup] Found ${rawNodes.length} events from gql-ext API`);

  const allEvents: ScraperEvent[] = rawNodes.map(normalizeEvent);

  // A backstop for online events with a host outside Singapore: the feed has
  // carried the host's own offset since 2026-11-30, and stamped +08:00 before.
  const online = rawNodes.filter(isOnlineEvent).length;
  if (!refused) await enrichOnlineEventTimezones(allEvents);
  else if (online > 0) {
    reportCutShort({
      source: "meetup",
      selector: "online event detail pages",
      detail:
        `the site refused a listing page, so none of the ${online} online event pages was asked ` +
        "for and their timezones are not checked this run",
      url: GQL_ENDPOINT,
    });
  }

  // Strip the transient _meetupOnline marker — it's only used to route the
  // enrichment pass and is not a real DB column. (upsertEvents only
  // strips _pendingOccurrences, so we clean up here.)
  for (const ev of allEvents) {
    delete (ev as ScraperEvent & { _meetupOnline?: boolean })._meetupOnline;
  }

  // Generate occurrences for recurring events
  for (const event of allEvents) attachPendingOccurrences(event);

  return { events: allEvents };
}
