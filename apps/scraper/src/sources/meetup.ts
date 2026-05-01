import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents, upsertOccurrences } from "../lib/upsert.js";
import { parseOccurrenceText } from "../lib/occurrence-text-parser.js";
import { generateOccurrences, extractTimeFromISO } from "../lib/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrence-classifier.js";
import { extractMeetupPriceFromText } from "../lib/handlers/meetup-price.js";
import { supabase } from "../lib/supabase.js";
import type { EventInsert, ScraperEvent } from "@sg-today/types";

const GQL_ENDPOINT = "https://www.meetup.com/gql2";
const MAX_PAGES = 5;
const PAGE_SIZE = 20;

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
          going { totalCount }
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
  going?: { totalCount: number } | null;
  group?: { name: string; urlname: string } | null;
  venue?: { name?: string; address?: string; city?: string; country?: string } | null;
  feeSettings?: { amount?: number | null; currency?: string | null } | null;
  // imageUrl field removed - not in gql2 schema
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

  const res = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

  if (!res.ok) throw new Error(`Meetup gql2 fetch error: ${res.status}`);

  const json: GqlResponse = await res.json();

  if (json.errors?.length) {
    throw new Error(`Meetup gql2 errors: ${json.errors.map((e) => e.message).join(", ")}`);
  }

  const payload = json.data?.recommendedEvents;
  if (!payload) throw new Error("Meetup gql2: missing recommendedEvents in response");

  const nodes = payload.edges.map((edge) => edge.node);
  return { nodes, pageInfo: payload.pageInfo };
}

export function buildImageUrl(node: MeetupEventNode): string | null {
  // imageUrl field not available in gql2 schema, use featuredEventPhoto only
  const photo = node.featuredEventPhoto;
  if (!photo?.baseUrl || !photo?.id) return null;
  return `${photo.baseUrl.replace(/\/$/, "")}/${photo.id}/676x380.webp`;
}

export function normalizeEvent(node: MeetupEventNode): EventInsert {
  const feeAmount = node.feeSettings?.amount ?? null;
  const feeCurrency = node.feeSettings?.currency ?? null;
  const rawDescription = node.description ? String(node.description) : null;
  const description = rawDescription ? rawDescription.slice(0, 500) : null;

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

  return {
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
  console.log(`[meetup] Found ${rawNodes.length} events from gql2 API`);

  const allEvents: ScraperEvent[] = rawNodes.map(normalizeEvent);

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

      const parsed = parseOccurrenceText(scheduleText, scheduleText);
      if (parsed?.occurrences) {
        event._pendingOccurrences = parsed.occurrences;
      } else if (parsed?.weekdays) {
        const startDate = parsed.startDate ?? new Date(event.start_time).toISOString().slice(0, 10);
        const endDate =
          parsed.endDate ??
          (event.end_time ? new Date(event.end_time).toISOString().slice(0, 10) : startDate);
        const occs = generateOccurrences({
          startDate,
          endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
          endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
        });
        if (occs.length > 0) {
          event._pendingOccurrences = occs;
        }
      }
    }
  }

  const { created, updated } = await upsertEvents(allEvents);

  // Persist occurrences for recurring events
  for (const ev of allEvents) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "meetup")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) {
        await upsertOccurrences(data.id, pending);
      }
    }
  }

  return { found: allEvents.length, created, updated };
}
