import { fetchJsonRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportBudgetCap } from "../lib/health/budget-cap.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { isSentosaDay } from "../lib/handlers/sentosa.js";
import {
  apiEventToEvent,
  findEventListingComponent,
  jssEnd,
  jssId,
  jssItemToEvent,
  jssStart,
  jssTitle,
  parseResultCount,
  type JssComponent,
  type SentosaEvent,
} from "../lib/handlers/sentosa-listing.js";
import { supabase } from "../lib/store/supabase.js";
import { startOfSgtDay, type ScraperEvent } from "@sg-today/types";

// P2b (audit 2026-06-21): minimum healthy scrape size before the stale-row
// sweep is allowed to run. Below this, an API outage (returning 1-2
// vestigial rows) could accidentally deactivate the entire source. The
// sentosa eventlisting endpoint typically returns 7-9 rows per scrape, so
// this floor is comfortably below the normal volume.
const SENTOSA_SWEEP_MIN_HEALTHY = 3;

/**
 * Stale-row sweep — sentosa's eventlisting endpoint only returns the current
 * and next month, so rows whose run ended before the queried window never
 * reappear in the scrape (they have no "removed" signal). Without a sweep,
 * past-end rows stay `status='active'` indefinitely.
 *
 * Behaviour: mark rows whose `source_id` is NOT in the current scrape's seen
 * set AND whose `end_time` is before today as `status='inactive'`. An end is
 * stored as midnight of the last day, and the event is on that day (#182). Guard
 * against API outages via SENTOSA_SWEEP_MIN_HEALTHY — only sweep when the
 * scrape returned enough rows to trust the seen set as representative.
 *
 * Affects 1 event in the 2026-06-21 audit ("Movies by the Beach", DB
 * 2026-04-26 vs source 2025-11-01..2025-11-30 — long since past).
 */
async function sweepStaleSentosaRows(seenSourceIds: Set<string>): Promise<void> {
  if (seenSourceIds.size < SENTOSA_SWEEP_MIN_HEALTHY) {
    console.log(
      `[sentosa] Stale-row sweep skipped — only ${seenSourceIds.size} ` +
        `seen IDs (below SENTOSA_SWEEP_MIN_HEALTHY=${SENTOSA_SWEEP_MIN_HEALTHY}).`,
    );
    return;
  }
  // Postgres-style list expression for `.not("source_id", "in", "(...)")`.
  // IDs are quoted to defend against ones containing commas (sentosa's IDs
  // are GUID-like but the quoting is cheap insurance).
  const csv = [...seenSourceIds].map((id) => `"${String(id).replace(/"/g, '\\"')}"`).join(",");
  const endedBefore = startOfSgtDay(new Date()).toISOString();
  const { error } = await supabase
    .from("events")
    .update({ status: "inactive" })
    .eq("source", "sentosa")
    .eq("status", "active")
    .not("source_id", "in", `(${csv})`)
    .lt("end_time", endedBefore);
  if (error) {
    // Not thrown: the events are already written, so the run still succeeded.
    const message = error.message ?? String(error);
    console.error(`[sentosa] Stale-row sweep failed: ${message}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "stale-row sweep",
      detail: "stale-row sweep UPDATE failed — ended rows this listing no longer names stay active",
      sample: message,
      kind: "database",
    });
  } else {
    console.log(
      `[sentosa] Stale-row sweep complete (seen=${seenSourceIds.size}, ended before ${endedBefore}).`,
    );
  }
}

const APIM_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
const APIM_KEY = "26789059376f45f887c4ecea04fab146";
const EVENTS_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";

const BROWSER_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
};

interface SentosaResponse {
  code?: number;
  success?: boolean;
  data?: {
    /** Declared a number; parsed by `parseResultCount`, never trusted. */
    resultCount?: unknown;
    events?: SentosaEvent[];
  } | null;
}

/** One page of a month's listing, parsed at the boundary. */
interface MonthPage {
  events: SentosaEvent[];
  /** How many the month holds, or `null` when the API sent no usable count. */
  resultCount: number | null;
}

// The site's own listing asks for 9 events a page and fetches the next page
// on "Load more"; `resultCount` says how many the month holds. The page cap
// is a runaway guard: 90 a month, against 53 listed across all months on
// 2026-12-20.
const PAGE_SIZE = 9;
const MAX_PAGES_PER_MONTH = 10;

async function fetchMonthEvents(month: number): Promise<SentosaEvent[]> {
  const first = await fetchMonthPage(month, 1);
  if (!first) return [];

  const { resultCount } = first;
  const events = [...first.events];
  if (resultCount === null) {
    const detail =
      `month ${month} page 1 has no usable resultCount, so the run cannot tell how many ` +
      `pages the month holds and read only the first`;
    console.error(`[sentosa] ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "eventlisting API data.resultCount",
      detail,
      url: APIM_URL,
    });
    return events;
  }

  const pages = Math.ceil(resultCount / PAGE_SIZE);
  let failedPage: number | null = null;
  for (let page = 2; page <= Math.min(pages, MAX_PAGES_PER_MONTH); page++) {
    const next = await fetchMonthPage(month, page);
    if (!next) {
      failedPage = page;
      break;
    }
    events.push(...next.events);
  }
  console.log(`[sentosa] Month ${month}: ${events.length} events (total: ${resultCount})`);

  const readable = Math.min(resultCount, MAX_PAGES_PER_MONTH * PAGE_SIZE);
  if (events.length < readable) {
    const cause =
      failedPage === null ? `its pages held only ${events.length}` : `page ${failedPage} failed`;
    const detail =
      `month ${month} lists ${resultCount} events but ${cause} — ` +
      `${readable - events.length} not read this run`;
    console.error(`[sentosa] ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "eventlisting API pages (resultCount)",
      detail,
      url: APIM_URL,
    });
  }

  if (pages > MAX_PAGES_PER_MONTH) {
    reportBudgetCap({
      source: "sentosa",
      selector: "eventlisting API pages (MAX_PAGES_PER_MONTH)",
      detail:
        `month ${month} lists ${resultCount} events but the fetch budget is ` +
        `${MAX_PAGES_PER_MONTH} pages of ${PAGE_SIZE} — ${resultCount - events.length} not read this run`,
      url: APIM_URL,
    });
  }
  return events;
}

/** One page of a month's listing, or `null` when it failed (recorded). */
async function fetchMonthPage(month: number, pageNumber: number): Promise<MonthPage | null> {
  const page = await fetchJsonRecorded<SentosaResponse | null>("sentosa", APIM_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Ocp-Apim-Subscription-Key": APIM_KEY,
    },
    body: JSON.stringify({
      pageNumber,
      pageSize: PAGE_SIZE,
      language: "en",
      month,
      featuredEventID: "",
    }),
    record: recordListingFailure,
    notJson: {
      selector: "eventlisting API JSON",
      detail: "month API answered 200 with a body that is not JSON",
    },
  });
  if (!page.ok) {
    const { status, error } = page;
    if (status) {
      console.warn(`[sentosa] HTTP ${status} for month ${month} page ${pageNumber}`);
    } else if (page.notJson) {
      console.error(`[sentosa] Month ${month} answered 200 with a body that is not JSON: ${error}`);
    } else {
      console.error(`[sentosa] Fetch error for month ${month}: ${error}`);
    }
    return null;
  }

  const { body } = page;
  // HTTP 200 with the API's own error envelope is the API refusing to serve
  // us (since at least 2026-09-27: unsigned requests get `{code: 500}`). That is an
  // access failure, not markup we misread, so it goes with the fetch
  // failures. `error`, not `status`: the transport said 200.
  if (!body?.success) {
    const error = `eventlisting API answered success:false (code ${body?.code})`;
    console.error(`[sentosa] Month ${month} page ${pageNumber}: ${error}`);
    recordListingFailure({ source: "sentosa", url: APIM_URL, error });
    return null;
  }
  const events = body.data?.events;
  if (!Array.isArray(events)) {
    const detail = "month API answered success:true with no events list";
    console.error(`[sentosa] Month ${month} page ${pageNumber}: ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "eventlisting API data.events",
      detail,
      url: APIM_URL,
    });
    return null;
  }
  return { events, resultCount: parseResultCount(body.data?.resultCount) };
}

// ---------------------------------------------------------------------------
// JSS fallback: parse __JSS_STATE__ embedded in the page HTML
// ---------------------------------------------------------------------------

interface JssState {
  sitecore?: {
    route?: {
      placeholders?: Record<string, JssComponent[]>;
    };
  };
}

/** The events page HTML, or `null` when the request was rejected (recorded). */
async function fetchJssPage(): Promise<string | null> {
  const page = await fetchTextRecorded("sentosa", EVENTS_PAGE, {
    headers: BROWSER_HEADERS,
    record: recordListingFailure,
  });
  if (page.ok) return page.body;
  if (page.status) console.warn(`[sentosa] JSS fallback — HTTP ${page.status}`);
  else console.error(`[sentosa] JSS fallback fetch error: ${page.error}`);
  return null;
}

const JSS_EVENTS = "__JSS_STATE__ EventListing eventsResults.events";

/** The fallback page answered 200 and is not the page we know (#710). */
function reportWrongPage(selector: string, detail: string, sample?: string): void {
  console.error(`[sentosa] ${detail}`);
  recordStructureWarning({ source: "sentosa", selector, detail, url: EVENTS_PAGE, sample });
}

async function scrapeViaJss(): Promise<ScraperEvent[]> {
  try {
    const html = await fetchJssPage();
    if (html === null) return [];

    const scriptMatch = html.match(/<script[^>]*id="__JSS_STATE__"[^>]*>([\s\S]*?)<\/script>/);
    if (!scriptMatch) {
      reportWrongPage(
        "__JSS_STATE__",
        "the fallback page answered 200 without its __JSS_STATE__ script",
      );
      return [];
    }

    let jss: JssState;
    try {
      jss = JSON.parse(scriptMatch[1]) as JssState;
    } catch (err) {
      const detail = "the fallback page's __JSS_STATE__ is not JSON";
      reportWrongPage("__JSS_STATE__", detail, String(err));
      return [];
    }

    const placeholders = jss?.sitecore?.route?.placeholders ?? {};
    const topLevel = placeholders["jss-main"] ?? [];
    const allComponents: JssComponent[] = [];

    // Flatten all components from all top-level placeholder keys
    for (const comps of Object.values(placeholders)) {
      allComponents.push(...comps);
    }

    const eventListing = findEventListingComponent([...topLevel, ...allComponents]);
    if (!eventListing) {
      const names = [...new Set(allComponents.map((c) => c.componentName))].join(", ");
      const detail = "the fallback page has no EventListing component";
      reportWrongPage("__JSS_STATE__ EventListing", detail, `components: ${names}`);
      return [];
    }

    const results = eventListing.fields?.eventsResults;
    const rawCount = results?.resultCount;
    const resultCount = parseResultCount(rawCount);
    if (!Array.isArray(results?.events) && resultCount !== 0) {
      const names = Object.keys(results ?? eventListing.fields ?? {}).join(", ");
      const detail = "the fallback page's EventListing has no eventsResults.events list";
      reportWrongPage(JSS_EVENTS, detail, `fields: ${names}`);
      return [];
    }
    const events = results?.events ?? [];
    console.log(`[sentosa] JSS fallback — found ${events.length} events (total: ${resultCount})`);
    if (resultCount === null) {
      const detail =
        "the fallback page's EventListing has no usable resultCount, so the run cannot " +
        "tell whether its embedded events are the whole listing";
      console.error(`[sentosa] ${detail}`);
      recordStructureWarning({
        source: "sentosa",
        selector: "__JSS_STATE__ EventListing eventsResults.resultCount",
        detail,
        url: EVENTS_PAGE,
        sample: JSON.stringify(rawCount) ?? "undefined",
      });
    } else if (resultCount > events.length) {
      // The rest load only through the eventlisting API, which this run
      // could not read: that is why the fallback ran. Filed as "budget" so
      // the subject line escalates; the detail says the cap is not ours.
      const detail =
        `not a fetch cap: the eventlisting API returned no events this run (since at least 2026-09-27 ` +
        `it refuses requests without the site's request signature, answering HTTP 200 ` +
        `success:false), and the fallback page embeds only the first ${events.length} ` +
        `of ${resultCount} listed events`;
      console.error(`[sentosa] ${detail}`);
      recordStructureWarning({
        source: "sentosa",
        selector: "__JSS_STATE__ EventListing eventsResults.resultCount",
        detail,
        url: EVENTS_PAGE,
        truncation: "budget",
      });
    }

    reportMissingFields({
      source: "sentosa",
      list: JSS_EVENTS,
      url: EVENTS_PAGE,
      events,
      fields: { id: jssId, eventName: jssTitle, startDate: (e) => isSentosaDay(jssStart(e)) },
      optional: { endDate: (e) => isSentosaDay(jssEnd(e)) },
      texts: { startDate: jssStart, endDate: jssEnd },
      nameOf: (e) => jssTitle(e) ?? jssId(e),
    });

    return events.flatMap((item) => jssItemToEvent(item) ?? []);
  } catch (err) {
    const detail = "the fallback page threw while it was parsed";
    reportWrongPage("__JSS_STATE__ EventListing", detail, String(err));
    return [];
  }
}

export const scrapeSentosa = defineSource({
  source: "sentosa",
  listing: "partial",
  collect: collectSentosa,
});

async function collectSentosa(): Promise<PartlyCollected | null> {
  const now = new Date();
  const currentMonth = now.getMonth() + 1; // 1-12
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;

  const [currentEvents, nextEvents] = await Promise.all([
    fetchMonthEvents(currentMonth),
    fetchMonthEvents(nextMonth),
  ]);

  const listed = [...currentEvents, ...nextEvents];
  reportMissingFields({
    source: "sentosa",
    list: "eventlisting API data.events",
    url: APIM_URL,
    events: listed,
    fields: {
      id: (e) => e.id,
      eventName: (e) => e.eventName,
      startDate: (e) => isSentosaDay(e.startDate),
    },
    optional: { endDate: (e) => isSentosaDay(e.endDate) },
    nameOf: (e) => e.eventName ?? e.id,
  });

  // Deduplicate by id across both months
  const seen = new Set<string>();
  const allEvents: SentosaEvent[] = [];

  for (const ev of listed) {
    if (!ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);
    allEvents.push(ev);
  }

  // If API returned events, use them
  if (allEvents.length > 0) {
    const inserts = allEvents.flatMap((ev) => apiEventToEvent(ev) ?? []);

    console.log(`[sentosa] Total events collected (API): ${inserts.length}`);
    // Stale-row sweep: P2b (audit 2026-06-21). Runs only after a healthy
    // API scrape — the JSS fallback path (below) is skipped because an API
    // outage means the seen set is unreliable.
    return { events: inserts, afterwards: () => sweepStaleSentosaRows(seen) };
  }

  // API returned nothing — try JSS fallback
  console.log("[sentosa] API returned 0 events — trying JSS page fallback");
  const jssInserts = await scrapeViaJss();

  if (jssInserts.length === 0) {
    console.log("[sentosa] No events found via API or JSS fallback");
    return null;
  }

  console.log(`[sentosa] Total events collected (JSS fallback): ${jssInserts.length}`);
  return { events: jssInserts };
}
