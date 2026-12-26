import { politeFetch } from "../lib/fetch/fetch.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { attachPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import { extractMeetupPriceFromText } from "../lib/handlers/meetup-price.js";
import { PLACES } from "../lib/handlers/singapore-towns.js";
import { overrideFromDetailJsonLd } from "../lib/jsonld/detail-override.js";
import type { JsonLdEvent } from "../lib/jsonld/jsonld-extractor.js";
import { fromISO, SGT, toUtcIso } from "../lib/dates/sgt-time.js";
import { isRefusal } from "../lib/health/fetch-failure-stats.js";
import {
  reportChosenLimit,
  reportCutShort,
  reportDeadEnd,
  reportPageFailed,
  withinBudget,
} from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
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
 * review). The owner decided against that on 2026-12-25.
 */
const MAX_PAGES = 5;
/** The site does not say how many pages there are. */
const PAGES_COUNTED = "about 29";
const PAGE_SIZE = 20;

// Event pages read per run, failed ones included: of the online events (timezone correction)
// and of those without a venue in the listing (which country). On 2026-12-25 these were 16
// and 10. Meetup's pages rate-limit aggressively; 50 fetches keeps us well below.
const DETAIL_FETCH_LIMIT = 50;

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

/** Where a meetup is held: "A hall, Manila" and "ph". */
interface Place {
  name: string;
  /** As Meetup writes it, in small letters. Singapore is always `HERE`. */
  country: string;
}
const HERE = "sg";

/** What a run has to know of a meetup besides its row. */
type MeetupEvent = ScraperEvent & {
  _meetupOnline?: boolean;
  /** Null for a meetup that is not online and whose place is not known. */
  _meetupPlace?: Place | null;
  /** The text gives a place in Singapore where people meet: a trip to Johor starts there. */
  _meetsHere?: boolean;
};

function placeOf(country: unknown, ...names: unknown[]): Place | null {
  if (typeof country !== "string" || !country.trim()) return null;
  const known = names.filter((name) => typeof name === "string" && name.trim());
  const code = country.trim().toLowerCase();
  return { name: known.join(", "), country: code === "singapore" ? HERE : code };
}

/** A few words of one sentence. The dot of "7.30am" does not end it. */
const WORDS = String.raw`(?:[^\n.]|\.\d){0,60}?`;
/**
 * "Meet at Woodlands MRT", "Meeting point: Kranji", "Departs from HarbourFront at 9am". "Meet founders
 * from Singapore" is no place to meet.
 */
const MEET = [
  String.raw`(?:meet(?:ing|[- ]?up)?|gathering|assembly|pick[- ]?up) (?:point|place|spot|location|venue)\b`,
  String.raw`(?:meet|gather|assemble|pick[- ]?up)\b${WORDS}(?:\b(?:at|in|outside|near)\b|[@:：])`,
  String.raw`(?:depart(?:s|ing|ure)?|leav(?:e|es|ing)|set(?:ting)? off)\b${WORDS}\bfrom\b`,
].join("|");
const MEETS_HERE = new RegExp(
  String.raw`\b(?:${MEET})${WORDS}\b(?:MRT|LRT|Singapore|${PLACES})\b`,
  "i",
);

const ADULTS_ONLY = /\badults? only\b|\bstrictly (?:18|21)\b/i;
/**
 * A text that says so of everybody there. "The bar is adults only", "children under 18 with an adult"
 * and "must be 18 to buy a drink" do not.
 */
const ALL_ARE_ADULTS =
  /\b(?:(?:all|every) (?:participants?|attendees?|guests?|members?)|everyone|participants|attendees) must be (?:at least |over |above )?(?:18|19|20|21)\b(?![^\n.]{0,25}\bto (?:drink|buy|purchase|order|consume)\b)/i;

const PAY_NOW = /\bPayNow\b/i;
/** Not "No cash - PayNow only" or "Don't forget to PayNow". */
const NO_PAY_NOW =
  /\b(?:no|without|(?:not|cannot|can't|don't) (?:accept|take|use)(?:ing)?) PayNow\b|\bPayNow (?:(?:is|was) )?(?:not|unavailable)\b|\bPayNow isn't\b/i;

/**
 * Whether a fee is paid by PayNow, which transfers Singapore dollars only. Meetup takes the currency
 * from the group, and one that was set up in Australia asks "A$5.20" for a game in Punggol (#893).
 * A text that names that currency itself means it.
 */
function isPaidByPayNow(text: string, currency: string): boolean {
  const named = new RegExp(String.raw`\b(?:${currency}(?![a-z])|${currency.slice(0, 2)}?\$)`, "i");
  return PAY_NOW.test(text) && !NO_PAY_NOW.test(text) && !named.test(text);
}

export function normalizeEvent(node: MeetupEventNode): MeetupEvent {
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

  // Undefined for an online event, null when the listing gives no venue.
  const { name, address, city, country } = node.venue ?? {};
  const place = isOnlineEvent(node) ? undefined : placeOf(country, name, address, city);
  if (place !== undefined && isPaidByPayNow(rawDescription ?? "", currency)) currency = "SGD";

  const insert: MeetupEvent = {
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

  // The text that is stored can end before it says so (#895).
  if (ADULTS_ONLY.test(insert.title) || ALL_ARE_ADULTS.test(rawDescription ?? "")) {
    insert._categoryHint = "Adults only";
  }

  // Tag online events so enrichOnlineEventTimezones can find them later.
  // Like every `_` field, the marker is not written to the database.
  if (place === undefined) insert._meetupOnline = true;
  else insert._meetupPlace = place;
  if (MEETS_HERE.test(rawDescription ?? "")) insert._meetsHere = true;

  return insert;
}

/** True when an event's eventType signals an online (non-physical) event. */
function isOnlineEvent(node: MeetupEventNode): boolean {
  const t = (node.eventType ?? "").toUpperCase();
  return t === "ONLINE" || t === "VIRTUAL";
}

/** The place that an event page names, the one in Singapore first. */
function placeOnPage(ld: JsonLdEvent | null): Place | null {
  const places = [ld?.location ?? []].flat().flatMap(({ "@type": type, name, address }) => {
    const { streetAddress, addressLocality: town, addressCountry: country } = address ?? {};
    return (type === "Place" && placeOf(country, name, streetAddress, town)) || [];
  });
  return places.find(({ country }) => country === HERE) ?? places[0] ?? null;
}

/**
 * With more meetups than this in another country, it is Meetup that has changed how it writes the
 * country. The listing is one of Singapore: none of its 88 on 2026-12-25 had a venue abroad.
 */
const MOST_ABROAD = 5;

/** Why a meetup at a place that is not in Singapore by its country may be here all the same. */
function whyHere({ _meetupPlace: place, _meetsHere }: MeetupEvent): string | null {
  if (!place) return null;
  if (!/^[a-z]{2}$/.test(place.country)) {
    return `has the country code "${place.country}", which we do not know`;
  }
  if (/\bsingapore\b/i.test(place.name)) {
    return "is in another country by its code, but its place names Singapore";
  }
  return _meetsHere
    ? "is in another country, but its text gives a place to meet in Singapore"
    : null;
}

/**
 * Leaves out the meetups that are held in another country (#893). The digest names them, and those
 * that may be here after all, which stay. When there are many, all stay: the run would look fine
 * while nearly every meetup left the site (#872).
 */
function dropAbroad(events: MeetupEvent[]): MeetupEvent[] {
  const abroad = new Set(events.filter(({ _meetupPlace: p }) => p && p.country !== HERE));
  // A trip that starts here is abroad by its country too, and says nothing of how Meetup writes it.
  if ([...abroad].filter(({ _meetsHere }) => !_meetsHere).length > MOST_ABROAD) {
    const detail =
      `${abroad.size} of ${events.length} meetups are not in Singapore by their country, more than ` +
      `${MOST_ABROAD}, so Meetup has probably changed how it writes the country — all are written, ` +
      "also those abroad";
    console.error(`[meetup] ${detail}`);
    const countries = new Set([...abroad].map((event) => event._meetupPlace?.country));
    recordStructureWarning({
      source: "meetup",
      selector: "venue.country",
      detail,
      url: GQL_ENDPOINT,
      sample: `countries: ${[...countries].join(", ")}`,
    });
    return events;
  }
  return events.filter((event) => {
    if (!abroad.has(event)) return true;
    const { _meetupPlace: place, source_id, source_url, title } = event;
    const doubt = whyHere(event);
    recordStructureWarning({
      source: "meetup",
      subject: source_id,
      url: source_url ?? undefined,
      sample: `${title} (${[place?.name, place?.country].filter(Boolean).join(", ")})`,
      ...(doubt
        ? {
            selector: "meetups that may be outside Singapore",
            detail: `${source_id} ${doubt}, so it is on the site`,
            kind: "unwritten",
          }
        : {
            selector: "meetups outside Singapore",
            detail: `${source_id} is outside Singapore, so it is not on the site`,
            kind: "overseas",
          }),
    });
    return doubt !== null;
  });
}

/**
 * Reads the times of a meetup in Singapore as the clock on the wall. Meetup writes them in the
 * timezone of the group, and the host of one that was set up in Brisbane types "7 PM" for 7 PM in
 * Singapore: "2027-01-02T19:00+10:00" (#893). An online event has a host in that timezone.
 */
function keepWallClock(event: MeetupEvent): void {
  if (event._meetupPlace?.country !== HERE || event.start_time !== event.raw_date_text) return;
  const start = fromISO(event.start_time);
  if (!start.isValid || start.offset === start.setZone(SGT).offset) return;
  const inSingapore = (iso: string) => toUtcIso(fromISO(iso).setZone(SGT, { keepLocalTime: true }));
  event.start_time = inSingapore(event.start_time);
  if (event.end_time) event.end_time = inSingapore(event.end_time);
}

/**
 * Take the times of an online event's own page, whose JSON-LD has the host's
 * true offset, where they differ from the GraphQL value. And the place of a
 * meetup for which the listing has no venue: one in Manila was on the site (#893).
 *
 * The old gql2 `recommendedEvents` feed always stamped `dateTime` with +08:00
 * (the caller's filter timezone) wherever the host was, so an event in Bangkok
 * (+07:00) or India (+05:30) was off by `8 - actualOffset` hours. gql-ext
 * (since 2026-11-30) was measured carrying the host's real offset (+07:00 /
 * +05:30 / +10:00 on 9 of 97 events), so this is now a backstop.
 */
export async function enrichOnlineEventTimezones(
  events: MeetupEvent[],
  fetchFn?: typeof fetch,
): Promise<number> {
  // _meetupOnline is a transient marker set during normalizeEvent. We can't
  // re-derive eventType from the ScraperEvent shape, so the scrapeMeetup
  // pipeline tags online events on the way in.
  const online = events.filter((ev) => ev._meetupOnline);
  const unplaced = events.filter((ev) => ev._meetupPlace === null);
  const placePages: Array<JsonLdEvent & { event: MeetupEvent }> = [];
  const { asked, failed, corrected } = await overrideFromDetailJsonLd(
    [...online, ...unplaced],
    {
      source: "meetup",
      url: GQL_ENDPOINT,
      within: (listed) =>
        withinBudget(listed, DETAIL_FETCH_LIMIT, (count) => ({
          source: "meetup",
          selector: "event pages (DETAIL_FETCH_LIMIT)",
          detail:
            `${count} event pages to read but the fetch budget is ` +
            `${DETAIL_FETCH_LIMIT} — ${count - DETAIL_FETCH_LIMIT} not read this run, ` +
            "so their timezones and countries are not checked",
          url: GQL_ENDPOINT,
        })),
      cutShort: (read, why) => ({
        selector: "event pages",
        detail:
          `read ${read} event pages before ${why}, so the timezones and the countries of the rest ` +
          "are not checked this run",
      }),
      onPage: (event: MeetupEvent, ld) => {
        if (event._meetupPlace !== null) return;
        event._meetupPlace = placeOnPage(ld);
        placePages.push({ "@type": [], ...ld, event });
      },
    },
    fetchFn,
  );
  reportMissingFields({
    source: "meetup",
    list: "event pages",
    url: GQL_ENDPOINT,
    events: placePages,
    fields: {},
    optional: { country: ({ event }) => event._meetupPlace },
    nameOf: ({ event }) => event.title,
  });
  if (asked > 0) {
    const unread = failed > 0 ? ` (${failed} failed to load)` : "";
    console.log(`[meetup] Read ${asked} event pages${unread}; corrected ${corrected} timezones`);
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

  const listed = rawNodes.map(normalizeEvent);

  // A backstop for online events with a host outside Singapore: the feed has
  // carried the host's own offset since 2026-11-30, and stamped +08:00 before.
  const toRead = listed.filter((ev) => ev._meetupOnline || ev._meetupPlace === null).length;
  if (!refused) await enrichOnlineEventTimezones(listed);
  else if (toRead > 0) {
    reportCutShort({
      source: "meetup",
      selector: "event pages",
      detail:
        `the site refused a listing page, so none of the ${toRead} event pages was asked for and ` +
        "their timezones and countries are not checked this run",
      url: GQL_ENDPOINT,
    });
  }
  const allEvents = dropAbroad(listed);
  allEvents.forEach(keepWallClock);

  // Generate occurrences for recurring events
  for (const event of allEvents) attachPendingOccurrences(event);

  return { events: allEvents };
}
