import { fetchJsonRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportBudgetCap } from "../lib/health/budget-cap.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { sgtDate } from "../lib/dates/sgt-time.js";
import { htmlToText } from "../lib/fetch/html-utils.js";
import { pauseBetweenPages } from "../lib/fetch/page-pause.js";
import { parseSitemapXml } from "../lib/fetch/sitemap-parser.js";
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
import {
  pageEnd,
  pageStart,
  pageTitle,
  pageToEvent,
  readJssState,
  readSentosaPage,
  sentosaEventSlug,
  type SentosaPage,
} from "../lib/handlers/sentosa-page.js";
import { supabase } from "../lib/store/supabase.js";
import { fetchAllPages } from "@sg-today/supabase-client";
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

// ---------------------------------------------------------------------------
// The sitemap's event pages: every event, where the two listings give a part
// ---------------------------------------------------------------------------

const SITEMAP_URL = "https://www.sentosa.com.sg/sitemap.xml";
const PAGE_CONCURRENCY = 3;
/** One request a second on average, as `docs/legal-compliance-audit.md` sets for sentosa. */
const BATCH_PAUSE_MS = PAGE_CONCURRENCY * 1000;
const DAY_MS = 86_400_000;

/** The sitemap's event pages. Empty when it gave none, which is recorded. */
async function fetchEventPageUrls(): Promise<string[]> {
  const sitemap = await fetchTextRecorded("sentosa", SITEMAP_URL, {
    headers: BROWSER_HEADERS,
    record: recordListingFailure,
  });
  if (!sitemap.ok) {
    console.error(`[sentosa] sitemap: ${sitemap.error ?? `HTTP ${sitemap.status}`}`);
    return [];
  }
  const urls = parseSitemapXml(sitemap.body).filter((url) => sentosaEventSlug(url) !== null);
  if (urls.length === 0) {
    const detail = "the sitemap names no page like /en/things-to-do/events/<name>/";
    console.error(`[sentosa] ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "sitemap event pages",
      detail,
      url: SITEMAP_URL,
      sample: sitemap.body.slice(0, 200),
    });
  }
  return urls;
}

/** The event pages by the address the sitemap has for them, which can redirect to `url`. */
type SitemapPages = Map<string, SentosaPage>;

/** A page that answers 404 is gone, not unread. */
const isGone = (failure: { status?: number }) => failure.status === 404 || failure.status === 410;

/**
 * Read the event pages, `PAGE_CONCURRENCY` at a time. A 403 or a 429, or a batch in
 * which nothing loads, is the site refusing us: the run stops asking, and the pages
 * left are recorded as not requested.
 */
async function readEventPages(
  urls: string[],
): Promise<{ pages: SitemapPages; gone: number; unread: string[] }> {
  const pages: SitemapPages = new Map();
  const failed: Array<Omit<FetchFailure, "count">> = [];
  let refused = false;
  for (let i = 0; i < urls.length && !refused; i += PAGE_CONCURRENCY) {
    if (i > 0) await pauseBetweenPages(BATCH_PAUSE_MS);
    const failedBefore = failed.length;
    const batch = urls.slice(i, i + PAGE_CONCURRENCY);
    const answers = await Promise.all(
      batch.map((url) =>
        fetchTextRecorded("sentosa", url, {
          headers: BROWSER_HEADERS,
          record: (failure) => failed.push(failure),
        }),
      ),
    );
    for (const [n, page] of answers.entries()) {
      // After a redirect the page belongs to the address it came from.
      if (page.ok) pages.set(batch[n], readSentosaPage(page.finalUrl, page.body));
    }
    const lost = failed.slice(failedBefore).filter((f) => !isGone(f));
    refused =
      lost.length === PAGE_CONCURRENCY || lost.some((f) => f.status === 403 || f.status === 429);
    if (refused) {
      const left = urls.slice(i + PAGE_CONCURRENCY);
      console.error(`[sentosa] event pages refused; ${left.length} not requested`);
      const error = "not requested, the site refused the pages before it";
      failed.push(...left.map((url) => ({ source: "sentosa", url, error })));
    }
  }
  const gone = failed.filter(isGone).length;
  const unread = failed.filter((f) => !isGone(f)).map((f) => f.url ?? "");
  recordSweepFailures(failed, urls.length, {
    fewEscalate: refused,
    answered: pages.size + gone,
  });
  return { pages, gone, unread };
}

interface StoredRow {
  source_id: string;
  source_url: string | null;
  title: string;
  status: string;
  start_time: string;
  end_time: string | null;
}

const isOver = (row: StoredRow) =>
  !!row.end_time && Date.parse(row.end_time) < startOfSgtDay(new Date()).getTime();

/**
 * The stored rows by their page's slug. An event page does not carry the GUID that the
 * listings use as id and our rows are stored under, so a page finds its row by address;
 * an event with no row yet is stored under its slug.
 *
 * Throws when the rows cannot be read: written blind, every event of the site would get
 * a second row.
 */
async function loadStoredRows(): Promise<Map<string, StoredRow>> {
  const { rows } = await fetchAllPages<StoredRow>(async (offset, pageSize) => {
    const { data, count, error } = await supabase
      .from("events")
      .select("source_id, source_url, title, status, start_time, end_time", { count: "exact" })
      .eq("source", "sentosa")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`[sentosa] reading the stored rows failed: ${error.message}`);
    return { rows: data ?? [], total: count };
  });
  const bySlug = new Map<string, StoredRow>();
  for (const row of rows) {
    const slug = sentosaEventSlug(row.source_url);
    if (slug && !bySlug.has(slug)) bySlug.set(slug, row);
  }
  return bySlug;
}

/**
 * Finds the stored row of an event whose page moved, and files it in `stored` under the
 * new address as well (#858). Only a row that the site shows counts: on a cancelled one
 * the event would stay hidden.
 *
 * First by redirect: the sitemap still has the row's address, which leads to the page.
 * Then by title and start day, when exactly one page without a row and one row without a
 * page have them: a wrong row joins two events, a second row is reported as abandoned.
 */
function followMovedPages(
  stored: Map<string, StoredRow>,
  pages: SitemapPages,
  unread: string[],
  events: ScraperEvent[],
): void {
  const shown = new Map([...stored].filter(([, row]) => row.status === "active" && !isOver(row)));
  // The addresses whose event is still there, or may be.
  const claimed = new Set(unread.map(sentosaEventSlug));
  for (const [sitemapUrl, { url }] of pages) {
    const slug = sentosaEventSlug(url);
    const oldSlug = sentosaEventSlug(sitemapUrl);
    if (!slug || !oldSlug) continue; // The address no longer leads to an event.
    claimed.add(slug).add(oldSlug);
    const row = shown.get(oldSlug);
    if (row && !stored.has(slug)) stored.set(slug, row);
  }

  // The title of a listing is stored as written, that of a page as its text.
  const nameAndDay = (e: { title: string; start_time: string }) =>
    `${htmlToText(e.title)} ${sgtDate(e.start_time)}`;
  const left = [...shown].filter(([slug]) => !claimed.has(slug)).map(([, row]) => row);
  const rowless = events.filter((event) => !stored.has(event.source_id));
  for (const event of rowless) {
    const isSame = (e: StoredRow | ScraperEvent) => nameAndDay(e) === nameAndDay(event);
    const rows = left.filter(isSame);
    if (rows.length === 1 && rowless.filter(isSame).length === 1) {
      stored.set(event.source_id, rows[0]);
    }
  }
}

/**
 * Each event on its stored row, if it has one: under the row's id, and with the row's end
 * when it gives none itself. An event that has begun and has no end is off the site. An end
 * before the event's start is that of an earlier edition.
 *
 * A page's own id is its slug, so a row with that id whose page moved belongs to another
 * event. Two events under one id are written as one: the event without a row gets a free id.
 */
function onStoredRows(events: ScraperEvent[], stored: Map<string, StoredRow>): ScraperEvent[] {
  const rows = new Map([...stored.values()].map((row) => [row.source_id, row]));
  const ids = new Set(events.map((event) => event.source_id));
  return events.map((event) => {
    const slug = sentosaEventSlug(event.source_url) ?? "";
    let row = stored.get(slug);
    if (event.source_id !== slug) {
      // An event of a listing has a GUID, which says more than the address: the row there
      // can be that of another event of this run.
      if (row && ids.has(row.source_id)) row = undefined;
      row = rows.get(event.source_id) ?? row;
    }
    if (row) {
      const keepsEnd = row.end_time && Date.parse(row.end_time) >= Date.parse(event.start_time);
      const end_time = event.end_time ?? (keepsEnd ? row.end_time : null);
      return { ...event, source_id: row.source_id, end_time };
    }
    if (!rows.has(event.source_id)) return event;
    let n = 2;
    while (rows.has(`${slug}-${n}`) || ids.has(`${slug}-${n}`)) n++;
    return { ...event, source_id: `${slug}-${n}` };
  });
}

/**
 * Compare the pages with the count the site's own listing gives, so a sitemap that stops
 * naming new events does not read as a quiet month. `held` counts the pages not known to
 * be over. Returns the listing's count, or null when it gives none.
 */
async function checkAgainstListing(held: number): Promise<number | null> {
  const html = await fetchJssPage();
  if (html === null) return null;
  const placeholders = readJssState<JssState>(html)?.sitecore?.route?.placeholders ?? {};
  const listing = findEventListingComponent(Object.values(placeholders).flat());
  const listed = parseResultCount(listing?.fields?.eventsResults?.resultCount);
  if (listed !== null && listed <= held) return listed;
  reportWrongPage(
    "sitemap event pages against EventListing resultCount",
    listed === null
      ? "the events page gives no usable resultCount, so the run cannot tell whether the sitemap names every event"
      : `the events page lists ${listed} events and the sitemap's pages hold ${held}, so the sitemap misses some`,
  );
  return listed;
}

/** The events of the sitemap's pages, or null when no page gave one. */
async function collectEventPages(stored: Map<string, StoredRow>): Promise<Collected | null> {
  const urls = await fetchEventPageUrls();
  if (urls.length === 0) return null;
  const { pages: byAddress, gone, unread } = await readEventPages(urls);
  const pages = [...byAddress.values()];
  reportMissingFields({
    source: "sentosa",
    list: "event page __JSS_STATE__ context.pageData.dataSourceFields",
    url: pages[0]?.url ?? SITEMAP_URL,
    events: pages,
    fields: {
      "eventName.value": pageTitle,
      "startDate.value": (page) => isSentosaDay(pageStart(page)),
    },
    optional: { "endDate.value": (page) => isSentosaDay(pageEnd(page)) },
    nameOf: (page) => sentosaEventSlug(page.url) ?? page.url,
  });

  const today = startOfSgtDay(new Date()).getTime();
  const read = pages.map((page) => ({
    slug: sentosaEventSlug(page.url),
    event: pageToEvent(page),
  }));
  const found = read.flatMap(({ event }) => event ?? []);
  followMovedPages(stored, byAddress, unread, found);
  const unwritten = new Set<string>();
  for (const { slug, event } of read) {
    const row = stored.get(slug ?? "");
    if (!event && row) unwritten.add(row.source_id);
  }
  const events: ScraperEvent[] = [];
  let over = 0;
  for (const event of onStoredRows(found, stored)) {
    const row = stored.get(sentosaEventSlug(event.source_url) ?? "");
    const shown = row && !isOver(row);
    const lastDay = event.end_time ? Date.parse(event.end_time) : Infinity;
    // The listing can still count an event that ended last night.
    if (lastDay < today - DAY_MS) over++;
    // The sitemap keeps past events. One that is over is written only to end a stored
    // row the site still shows (a run cut short).
    if (lastDay >= today || shown) events.push(event);
  }
  console.log(
    `[sentosa] Sitemap: ${urls.length} event pages, ${pages.length} read, ${events.length} events to store`,
  );
  if (events.length === 0) return null;

  const held = urls.length - gone - over;
  const listed = await checkAgainstListing(held);
  return {
    events,
    unwritten,
    coverage:
      listed !== null && listed > held
        ? { read: held, total: listed, unit: "listed events" }
        : { read: urls.length - unread.length, total: urls.length, unit: "event pages" },
  };
}

export const scrapeSentosa = defineSource({
  source: "sentosa",
  listing: "complete",
  collect: collectSentosa,
});

/** A run on the fallback read a part of the listing, so no row can be called abandoned. */
const FALLBACK_COVERAGE = { read: 0, total: null, unit: "event pages" };

/**
 * The sitemap's event pages first. The API and the events page behind it are the
 * fallback for a run in which no event page can be read: the API refuses unsigned
 * requests since at least 2026-09-27, and the events page embeds only its first 9 events.
 */
async function collectSentosa(): Promise<Collected | null> {
  const stored = await loadStoredRows();
  const fromPages = await collectEventPages(stored);
  if (fromPages) return fromPages;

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
    const inserts = onStoredRows(
      allEvents.flatMap((ev) => apiEventToEvent(ev) ?? []),
      stored,
    );
    // An event that gives no day is still listed: the sweep leaves its row alone.
    const listedIds = new Set([...seen, ...inserts.map((ev) => ev.source_id)]);

    console.log(`[sentosa] Total events collected (API): ${inserts.length}`);
    // Stale-row sweep: P2b (audit 2026-06-21). Runs only after a healthy
    // API scrape — the JSS fallback path (below) is skipped because an API
    // outage means the seen set is unreliable.
    return {
      events: inserts,
      coverage: FALLBACK_COVERAGE,
      afterwards: () => sweepStaleSentosaRows(listedIds),
    };
  }

  // API returned nothing — try JSS fallback
  console.log("[sentosa] API returned 0 events — trying JSS page fallback");
  const jssInserts = await scrapeViaJss();

  if (jssInserts.length === 0) {
    console.log("[sentosa] No events found via API or JSS fallback");
    return null;
  }

  console.log(`[sentosa] Total events collected (JSS fallback): ${jssInserts.length}`);
  return { events: onStoredRows(jssInserts, stored), coverage: FALLBACK_COVERAGE };
}
