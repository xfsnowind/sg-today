import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { upsertEvents } from "../lib/store/upsert.js";
import { persistPendingOccurrences } from "../lib/occurrences/persist-occurrences.js";
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import {
  generateOccurrences,
  extractTimeFromISO,
  lastSessionDate,
} from "../lib/occurrences/occurrence-generator.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";
import { extractMeetupPriceFromText } from "../lib/handlers/meetup-price.js";
import { extractEventJsonLd } from "../lib/jsonld/jsonld-extractor.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import { truncateWellFormed } from "../lib/store/well-formed-text.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

// www.meetup.com/gql2 answers every anonymous POST with a Fastly 403 (empty
// body) since 2026-11-28 — reproduced from a residential IP too, so it is not a
// CI egress block. api.meetup.com/gql-ext serves the same `recommendedEvents`
// query anonymously, with the same numeric event ids (so `source_id` carries
// over and no rows are orphaned). Its schema differs: Event.going does not
// exist (use `rsvps`), and requesting it fails validation for the whole query.
const GQL_ENDPOINT = "https://api.meetup.com/gql-ext";
const MAX_PAGES = 5;
const PAGE_SIZE = 20;

// JSON-LD enrichment cap for online events (timezone correction): detail
// pages read per run, failed ones included. Meetup detail pages rate-limit
// aggressively; 50 fetches keeps us well below.
const ONLINE_TZ_FETCH_LIMIT = 50;
const ONLINE_TZ_FETCH_TIMEOUT_MS = 10_000;
// Override start_time / end_time only when JSON-LD differs from the GraphQL
// value by more than this many minutes — small clock skews (DST boundary,
// timezone-name vs offset) shouldn't trigger a rewrite.
const TZ_OVERRIDE_THRESHOLD_MINUTES = 30;

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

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

  if (!res.ok) throw new Error(`Meetup gql-ext fetch error: ${res.status}`);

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

export function normalizeEvent(node: MeetupEventNode): EventInsert {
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

  const insert: EventInsert = {
    title: node.title ?? "Untitled",
    description,
    start_time: node.dateTime ?? new Date().toISOString(),
    end_time: node.endTime ?? null,
    category: categorizeEvent(node.title ?? "", description, isFree, "meetup"),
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
 * Re-fetch the meetup detail page for online events and override
 * start_time / end_time from the schema.org Event JSON-LD when the JSON-LD
 * carries a different timezone offset than the GraphQL value.
 *
 * Why: the old gql2 `recommendedEvents` feed always stamped `dateTime` with
 * +08:00 (the caller's filter timezone) regardless of where the host
 * actually was. gql-ext (since 2026-11-30) was measured carrying the host's
 * real offset (+07:00 / +05:30 / +10:00 on 9 of 97 events), so this is now a
 * backstop — it only rewrites when JSON-LD disagrees by > 30 min. For non-SG online events (Bangkok +07:00, India +05:30,
 * etc.) this produces a UTC value that's off by `8 - actualOffset` hours.
 * The detail page's JSON-LD includes the host's true offset, so we trust
 * that as the source of truth.
 *
 * Best-effort: a page that fails to load or parse is skipped, so a
 * Cloudflare 403 on one event won't break the whole scrape. A load failure is
 * recorded through `recordSweepFailures`, so a block reaches the digest (#126).
 * Reads at most ONLINE_TZ_FETCH_LIMIT pages per run, failed ones included, and
 * reports the rest as a budget truncation (#236).
 */
export async function enrichOnlineEventTimezones(
  events: EventInsert[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  // _meetupOnline is a transient marker set during normalizeEvent. We can't
  // re-derive eventType from the EventInsert shape, so the scrapeMeetup
  // pipeline tags online events on the way in.
  const candidates = events.flatMap((ev) =>
    (ev as ScraperEvent & { _meetupOnline?: boolean })._meetupOnline && ev.source_url
      ? [{ ev, url: ev.source_url }]
      : [],
  );
  if (candidates.length > ONLINE_TZ_FETCH_LIMIT) {
    const detail =
      `${candidates.length} online event pages to read but the fetch budget is ` +
      `${ONLINE_TZ_FETCH_LIMIT} — ${candidates.length - ONLINE_TZ_FETCH_LIMIT} not read this run, ` +
      "so their timezones are not checked";
    console.error(`[meetup] ${detail}`);
    recordStructureWarning({
      source: "meetup",
      selector: "online event detail pages (ONLINE_TZ_FETCH_LIMIT)",
      detail,
      url: GQL_ENDPOINT,
      truncation: "budget",
    });
  }

  const toRead = candidates.slice(0, ONLINE_TZ_FETCH_LIMIT);
  let count = 0;
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (const { ev, url } of toRead) {
    let html: string;
    try {
      const res = await fetchFn(url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(ONLINE_TZ_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        failed.push({ source: "meetup", url, status: res.status });
        continue;
      }
      // The abort timer still runs while the body streams.
      html = await res.text();
    } catch (err) {
      failed.push({
        source: "meetup",
        url,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    try {
      const ld = extractEventJsonLd(html);
      if (!ld?.startDate) continue;

      const newStart = new Date(String(ld.startDate));
      if (Number.isNaN(newStart.getTime())) continue;
      const oldStart = new Date(ev.start_time);
      if (Number.isNaN(oldStart.getTime())) continue;
      const deltaMin = Math.abs(newStart.getTime() - oldStart.getTime()) / 60_000;

      if (deltaMin >= TZ_OVERRIDE_THRESHOLD_MINUTES) {
        ev.start_time = newStart.toISOString();
        if (ld.endDate) {
          const newEnd = new Date(String(ld.endDate));
          if (!Number.isNaN(newEnd.getTime())) {
            ev.end_time = newEnd.toISOString();
          }
        }
        count++;
      }
    } catch {
      // Best-effort — skip a page whose JSON-LD will not parse.
    }
  }
  recordSweepFailures(failed, new Set(toRead.map(({ url }) => url)).size);
  if (toRead.length > 0) {
    const unread = failed.length > 0 ? ` (${failed.length} failed to load)` : "";
    console.log(
      `[meetup] Re-fetched ${toRead.length} online events${unread}; corrected ${count} timezones`,
    );
  }
  return count;
}

async function fetchAllEvents(): Promise<MeetupEventNode[]> {
  const allNodes: MeetupEventNode[] = [];
  let after: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const { nodes, pageInfo } = await fetchPage(after);
    allNodes.push(...nodes);
    console.log(
      `[meetup] Page ${page + 1}: fetched ${nodes.length} events (total so far: ${allNodes.length})`,
    );

    if (!pageInfo.hasNextPage || !pageInfo.endCursor) break;
    after = pageInfo.endCursor;
  }

  return allNodes;
}

export async function scrapeMeetup(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const rawNodes = await fetchAllEvents();
  console.log(`[meetup] Found ${rawNodes.length} events from gql-ext API`);

  const allEvents: ScraperEvent[] = rawNodes.map(normalizeEvent);

  // A backstop for online events with a host outside Singapore: the feed has
  // carried the host's own offset since 2026-11-30, and stamped +08:00 before.
  await enrichOnlineEventTimezones(allEvents);

  // Strip the transient _meetupOnline marker — it's only used to route the
  // enrichment pass and is not a real DB column. (upsertEvents only
  // strips _pendingOccurrences, so we clean up here.)
  for (const ev of allEvents) {
    delete (ev as ScraperEvent & { _meetupOnline?: boolean })._meetupOnline;
  }

  // Generate occurrences for recurring events
  for (const event of allEvents) {
    if (
      shouldGenerateOccurrences({
        source: event.source,
        start_time: event.start_time,
        end_time: event.end_time,
        raw_date_text: event.raw_date_text,
      })
    ) {
      const scheduleText = event.raw_date_text ?? "";
      event.is_recurring = true;
      event.recurrence_pattern = scheduleText;

      const parsed = parseOccurrenceText(scheduleText, scheduleText, "meetup");
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? sgtDate(event.start_time);
        const endDate =
          parsed.endDate ??
          (event.end_time ? lastSessionDate(event.start_time, event.end_time) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
          slots: parsed.slots,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  // Persist occurrences for recurring events (fault-tolerant per event — H5).
  const { created, updated } = await upsertEvents(allEvents, {
    afterWrite: (written) => persistPendingOccurrences("meetup", written),
  });

  return { found: allEvents.length, created, updated };
}
