import { categorizeEvent } from "../lib/categorize.js";
import { politeFetch } from "../lib/fetch.js";
import {
  type FetchFailure,
  recordFetchFailure,
  recordSweepFailures,
} from "../lib/fetch-failure-stats.js";
import { recordStructureWarning } from "../lib/structure-warnings.js";
import { upsertEvents } from "../lib/upsert.js";
import { reportAbandonedRows } from "../lib/abandoned-rows.js";
import { parseSitemapXml } from "../lib/sitemap-parser.js";
import { parseSentosaDate } from "../lib/handlers/sentosa.js";
import { parseSentosaPage, readJssState, sentosaEventSlug } from "../lib/handlers/sentosa-page.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import { supabase } from "../lib/supabase.js";
import type { ScraperEvent } from "@sg-today/types";

// P2b (audit 2026-06-21): minimum healthy scrape size before the stale-row
// sweep is allowed to run. Below this, an API outage (returning 1-2
// vestigial rows) could accidentally deactivate the entire source. The
// sentosa eventlisting endpoint typically returns 7-9 rows per scrape, so
// this floor is comfortably below the normal volume.
const SENTOSA_SWEEP_MIN_HEALTHY = 3;

// P2b (audit 2026-06-21): phrase-anchored free-admission detection.
// The previous `descLower.includes("free")` was too loose — it fired on
// "free shipping", "feel free", "stress-free", "carefree". Three real
// audit events ("Movies by the Beach", "Movies by the Beach: Family Fest",
// "Coastes: Fun on the Beach") use phrases like "Free entry, no
// pre-bookings required" and "All activities are complimentary". This
// regex matches those phrasings and rejects the false-positive tokens.
// Anchored on word boundaries + a required following keyword so bare
// occurrences of "free" no longer trigger.
const SENTOSA_FREE_ADMISSION_REGEX =
  /\b(?:free\s+(?:admission|entry|event|movie|to\s+attend)|no\s+(?:ticket|charge|pre-?booking)s?\s+(?:required|needed)|complimentary)\b/i;

/**
 * Detect free admission from event prose. Returns true when the description
 * carries an explicit free-entry phrase. See `SENTOSA_FREE_ADMISSION_REGEX`
 * for the matched phrasings.
 */
function detectSentosaFreeAdmission(...parts: (string | null | undefined)[]): boolean {
  const haystack = parts.filter(Boolean).join(" ");
  return SENTOSA_FREE_ADMISSION_REGEX.test(haystack);
}

/**
 * Stale-row sweep — sentosa's eventlisting endpoint only returns the current
 * and next month, so rows whose run ended before the queried window never
 * reappear in the scrape (they have no "removed" signal). Without a sweep,
 * past-end rows stay `status='active'` indefinitely.
 *
 * Behaviour: mark rows whose `source_id` is NOT in the current scrape's seen
 * set AND whose `end_time` is in the past as `status='inactive'`. Guard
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
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("events")
    .update({ status: "inactive" })
    .eq("source", "sentosa")
    .eq("status", "active")
    .not("source_id", "in", `(${csv})`)
    .lt("end_time", nowIso);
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
      `[sentosa] Stale-row sweep complete (seen=${seenSourceIds.size}, threshold past=${nowIso}).`,
    );
  }
}

const APIM_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
const APIM_KEY = "26789059376f45f887c4ecea04fab146";
const BASE_URL = "https://www.sentosa.com.sg";
const EVENTS_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";

const BROWSER_HEADERS = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

interface SentosaLocation {
  name: string;
}

interface SentosaCategory {
  name: string;
}

interface SentosaEvent {
  id: string;
  eventName: string;
  imageUrl: string;
  startDate: string;
  endDate: string;
  description: string;
  locations: SentosaLocation[];
  categories: SentosaCategory[];
  detailPageUrl: string;
}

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

/**
 * `resultCount` as a whole number, or `null` when it is missing or not one.
 * The JSS payload already ships fields in shapes other than the declared ones
 * (see `firstString`), so a numeric string is read too.
 */
function parseResultCount(raw: unknown): number | null {
  const n =
    typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

// Sentosa's JSS payload ships several fields as `string[]` instead of the
// `string` shape the types claim — e.g. `detailPageUrl: ["https://…"]`,
// `locations: ["Sentosa Cove"]`, `categories: ["LIFESTYLE"]`. Calling
// `.startsWith` on the array crashes the whole fallback. Coerce defensively.
export function firstString(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    for (const item of v) {
      if (typeof item === "string" && item.length > 0) return item;
    }
  }
  return null;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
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
    const detail =
      `month ${month} lists ${resultCount} events but the fetch budget is ` +
      `${MAX_PAGES_PER_MONTH} pages of ${PAGE_SIZE} — ${resultCount - events.length} not read this run`;
    console.error(`[sentosa] ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "eventlisting API pages (MAX_PAGES_PER_MONTH)",
      detail,
      url: APIM_URL,
      truncation: "budget",
    });
  }
  return events;
}

/** One page of a month's listing, or `null` when it failed (recorded). */
async function fetchMonthPage(month: number, pageNumber: number): Promise<MonthPage | null> {
  try {
    const res = await politeFetch(APIM_URL, {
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
    });

    if (!res.ok) {
      console.warn(`[sentosa] HTTP ${res.status} for month ${month} page ${pageNumber}`);
      recordFetchFailure({ source: "sentosa", url: APIM_URL, status: res.status });
      return null;
    }

    const body = (await res.json()) as SentosaResponse | null;
    // HTTP 200 with the API's own error envelope is the API refusing to serve
    // us (since at least 2026-09-27: unsigned requests get `{code: 500}`). That is an
    // access failure, not markup we misread, so it goes with the fetch
    // failures. `error`, not `status`: the transport said 200.
    if (!body?.success) {
      const error = `eventlisting API answered success:false (code ${body?.code})`;
      console.error(`[sentosa] Month ${month} page ${pageNumber}: ${error}`);
      recordFetchFailure({ source: "sentosa", url: APIM_URL, error });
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
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Body.json() throws SyntaxError only when the body arrived but is not
    // JSON (a WAF or maintenance page): a parse break, not an access failure.
    if (err instanceof SyntaxError) {
      console.error(
        `[sentosa] Month ${month} answered 200 with a body that is not JSON: ${message}`,
      );
      recordStructureWarning({
        source: "sentosa",
        selector: "eventlisting API JSON",
        detail: "month API answered 200 with a body that is not JSON",
        url: APIM_URL,
        sample: message,
      });
      return null;
    }
    console.error(`[sentosa] Fetch error for month ${month}: ${message}`);
    recordFetchFailure({ source: "sentosa", url: APIM_URL, error: message });
    return null;
  }
}

// ---------------------------------------------------------------------------
// JSS fallback: parse __JSS_STATE__ embedded in the page HTML
// ---------------------------------------------------------------------------

interface JssField<T = string> {
  value?: T;
  src?: string;
  href?: string;
  text?: string;
}

interface JssEventItem {
  // Nested Sitecore JSS shape (legacy)
  fields?: {
    eventName?: JssField;
    title?: JssField;
    description?: JssField;
    startDate?: JssField;
    endDate?: JssField;
    image?: JssField;
    imageUrl?: JssField;
    ctaLink?: JssField;
    detailPageUrl?: JssField;
    isFree?: JssField<boolean>;
    eventId?: JssField;
    id?: JssField;
    categories?: Array<{ fields?: { name?: JssField } }>;
    locations?: Array<{ fields?: { name?: JssField } }>;
  };
  id?: string;
  // Flat shape used by Sentosa's 2026 JSS layout — same fields without the
  // `{ value: ... }` wrapper. The 2026-05 audit found several fields ship as
  // `string[]` (single-element) rather than `string`; firstString() unwraps.
  eventName?: string;
  title?: string;
  description?: string;
  startDate?: string | string[];
  endDate?: string | string[];
  imageUrl?: string | string[];
  detailPageUrl?: string | string[];
  isFree?: boolean;
  locations?: Array<{ name?: string; fields?: { name?: JssField } } | string>;
  categories?: Array<{ name?: string; fields?: { name?: JssField } } | string>;
}

export interface JssComponent {
  componentName?: string;
  fields?: {
    eventsResults?: {
      events?: JssEventItem[];
      /** How many the listing holds; the page embeds only its first page. */
      resultCount?: unknown;
    };
  };
  placeholders?: Record<string, JssComponent[]>;
}

interface JssState {
  sitecore?: {
    route?: {
      placeholders?: Record<string, JssComponent[]>;
    };
  };
}

export function findEventListingComponent(components: JssComponent[]): JssComponent | null {
  for (const comp of components) {
    if (comp.componentName === "EventListing") return comp;
    if (comp.placeholders) {
      for (const nested of Object.values(comp.placeholders)) {
        const found = findEventListingComponent(nested);
        if (found) return found;
      }
    }
  }
  return null;
}

/** The events page HTML, or `null` when the request was rejected (recorded). */
async function fetchJssPage(): Promise<string | null> {
  try {
    const res = await politeFetch(EVENTS_PAGE, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      console.warn(`[sentosa] JSS fallback — HTTP ${res.status}`);
      recordFetchFailure({ source: "sentosa", url: EVENTS_PAGE, status: res.status });
      return null;
    }
    return await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[sentosa] JSS fallback fetch error: ${message}`);
    recordFetchFailure({ source: "sentosa", url: EVENTS_PAGE, error: message });
    return null;
  }
}

async function scrapeViaJss(): Promise<ScraperEvent[]> {
  try {
    const html = await fetchJssPage();
    if (html === null) return [];

    const scriptMatch = html.match(/<script[^>]*id="__JSS_STATE__"[^>]*>([\s\S]*?)<\/script>/);
    if (!scriptMatch) {
      console.warn("[sentosa] JSS fallback — __JSS_STATE__ script not found");
      return [];
    }

    let jss: JssState;
    try {
      jss = JSON.parse(scriptMatch[1]) as JssState;
    } catch {
      console.warn("[sentosa] JSS fallback — failed to parse __JSS_STATE__ JSON");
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
      console.warn("[sentosa] JSS fallback — EventListing component not found");
      return [];
    }

    const events: JssEventItem[] = eventListing.fields?.eventsResults?.events ?? [];
    const rawCount = eventListing.fields?.eventsResults?.resultCount;
    const resultCount = parseResultCount(rawCount);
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

    const inserts: ScraperEvent[] = [];

    for (const item of events) {
      const f = item.fields ?? {};
      // Sentosa's JSS payload comes in two shapes:
      //   - legacy: `item.fields.eventName.value` (Sitecore JSS field wrapper)
      //   - 2026: `item.eventName` (flat). Audit 2026-04-29 found the live
      //     site only emits the flat shape; we read both for safety.
      const title =
        f.eventName?.value?.trim() ??
        f.title?.value?.trim() ??
        item.eventName?.trim() ??
        item.title?.trim() ??
        null;
      if (!title) continue;

      const sourceId = item.id ?? f.eventId?.value ?? title.toLowerCase().replace(/\s+/g, "-");
      const rawDescriptionHtml = f.description?.value ?? item.description ?? null;
      const rawDescription = rawDescriptionHtml
        ? stripHtml(rawDescriptionHtml).slice(0, 500)
        : null;
      const isFree = detectSentosaFreeAdmission(rawDescriptionHtml, title);

      const startRaw = firstString(f.startDate?.value ?? item.startDate);
      const endRaw = firstString(f.endDate?.value ?? item.endDate);
      const startTime = startRaw ? parseSentosaDate(startRaw) : new Date().toISOString();
      const endTime = endRaw ? parseSentosaDate(endRaw) : null;

      const rawImage = firstString(f.image?.src ?? f.imageUrl?.value ?? item.imageUrl);
      const imageUrl = rawImage
        ? rawImage.startsWith("http")
          ? rawImage
          : `${BASE_URL}/${rawImage.replace(/^\//, "")}`
        : null;

      // 2026-05 audit: `item.detailPageUrl` is `string[]` in the live payload,
      // not `string`. firstString() unwraps both shapes; values are also
      // sometimes already absolute URLs, so skip BASE_URL when they are.
      const detailPath = firstString(
        f.ctaLink?.href ?? f.detailPageUrl?.value ?? item.detailPageUrl,
      );
      const sourceUrl = detailPath
        ? /^https?:\/\//i.test(detailPath)
          ? detailPath
          : `${BASE_URL}${detailPath.startsWith("/") ? "" : "/"}${detailPath}`
        : null;

      const venueFirst = item.locations?.[0];
      const venueHint =
        f.locations?.[0]?.fields?.name?.value ??
        (typeof venueFirst === "string"
          ? venueFirst
          : (venueFirst?.name ?? venueFirst?.fields?.name?.value ?? "")) ??
        "";
      const categoryFirst = item.categories?.[0];
      const categoryHint =
        f.categories?.[0]?.fields?.name?.value ??
        (typeof categoryFirst === "string"
          ? categoryFirst
          : (categoryFirst?.name ?? categoryFirst?.fields?.name?.value ?? "")) ??
        "";
      const categoryText = [title, rawDescription, venueHint, categoryHint]
        .filter(Boolean)
        .join(" ");

      inserts.push({
        title,
        description: rawDescription,
        start_time: startTime,
        end_time: endTime,
        category: categorizeEvent(title, categoryText),
        _categoryHint: [venueHint, categoryHint].filter(Boolean).join(" "),
        is_free: isFree,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "sentosa",
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies ScraperEvent);
    }

    return inserts;
  } catch (err) {
    console.error(`[sentosa] JSS fallback error: ${err}`);
    return [];
  }
}

// ---------------------------------------------------------------------------
// The sitemap's event pages: every event, where the two listings give a part
// ---------------------------------------------------------------------------

const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
const PAGE_CONCURRENCY = 3;
const DAY_MS = 86_400_000;

/** The sitemap's event pages. Empty when it gave none, which is recorded. */
async function fetchEventPageUrls(): Promise<string[]> {
  let xml: string;
  try {
    const res = await politeFetch(SITEMAP_URL, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      console.warn(`[sentosa] sitemap — HTTP ${res.status}`);
      recordFetchFailure({ source: "sentosa", url: SITEMAP_URL, status: res.status });
      return [];
    }
    xml = await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[sentosa] sitemap fetch error: ${message}`);
    recordFetchFailure({ source: "sentosa", url: SITEMAP_URL, error: message });
    return [];
  }
  const urls = parseSitemapXml(xml).filter((url) => sentosaEventSlug(url) !== null);
  if (urls.length === 0) {
    const detail = "the sitemap names no page like /en/things-to-do/events/<name>/";
    console.error(`[sentosa] ${detail}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "sitemap event pages",
      detail,
      url: SITEMAP_URL,
      sample: xml.slice(0, 200),
    });
  }
  return urls;
}

type EventPage = { url: string; html: string };

/** One event page, or why it was not read. */
async function fetchEventPage(url: string): Promise<EventPage | Omit<FetchFailure, "count">> {
  try {
    const res = await politeFetch(url, { headers: BROWSER_HEADERS });
    if (!res.ok) return { source: "sentosa", url, status: res.status };
    // After a redirect the page belongs to the address it came from.
    return { url: res.url || url, html: await res.text() };
  } catch (err) {
    return { source: "sentosa", url, error: err instanceof Error ? err.message : String(err) };
  }
}

/** A page that answers 404 is gone, not unread. */
const isGone = (failure: { status?: number }) => failure.status === 404 || failure.status === 410;

/**
 * Read the event pages, `PAGE_CONCURRENCY` at a time. A 403 or a 429, or a
 * batch in which nothing loads, is the site refusing us: the run stops asking,
 * and the pages left are recorded as not requested.
 */
async function readEventPages(
  urls: string[],
): Promise<{ pages: EventPage[]; gone: number; unread: number }> {
  const pages: EventPage[] = [];
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (let i = 0; i < urls.length; i += PAGE_CONCURRENCY) {
    const results = await Promise.all(urls.slice(i, i + PAGE_CONCURRENCY).map(fetchEventPage));
    const failures = results.filter((r) => !("html" in r)) as Array<Omit<FetchFailure, "count">>;
    failed.push(...failures);
    pages.push(...results.filter((r): r is EventPage => "html" in r));
    const refused =
      failures.some((f) => f.status === 403 || f.status === 429) ||
      failures.filter((f) => !isGone(f)).length === PAGE_CONCURRENCY;
    if (!refused) continue;
    const error = "not requested, the site refused the pages before it";
    const left = urls.slice(i + PAGE_CONCURRENCY);
    console.error(`[sentosa] event pages refused; ${left.length} not requested`);
    failed.push(...left.map((url) => ({ source: "sentosa", url, error })));
    break;
  }
  recordSweepFailures(failed, urls.length);
  const gone = failed.filter(isGone).length;
  return { pages, gone, unread: failed.length - gone };
}

type StoredRow = { source_id: string; source_url: string | null; end_time: string | null };

/**
 * The stored rows by their page's slug. An event page does not carry the GUID
 * that the listings use as id and our rows are stored under, so a page finds
 * its row by address; an event with no row yet is stored under its slug.
 *
 * Throws when the rows cannot be read: written blind, every event of the site
 * would get a second row.
 */
async function loadStoredRows(): Promise<Map<string, StoredRow>> {
  const pageSize = 1000;
  const bySlug = new Map<string, StoredRow>();
  let received = 0;
  for (;;) {
    const { data, count, error } = await supabase
      .from("events")
      .select("source_id, source_url, end_time", { count: "exact" })
      .eq("source", "sentosa")
      .order("source_id")
      .range(received, received + pageSize - 1);
    if (error) throw new Error(`[sentosa] reading the stored rows failed: ${error.message}`);
    for (const row of (data ?? []) as StoredRow[]) {
      const slug = sentosaEventSlug(row.source_url);
      if (slug && !bySlug.has(slug)) bySlug.set(slug, row);
    }
    received += data?.length ?? 0;
    if (!data?.length || received >= (count ?? 0)) return bySlug;
  }
}

/** Each event under the id its page's row is stored with, if it has one. */
function withStoredIds(events: ScraperEvent[], stored: Map<string, StoredRow>): ScraperEvent[] {
  const ids = new Set([...stored.values()].map((row) => row.source_id));
  return events.map((event) => {
    if (ids.has(event.source_id)) return event;
    const row = stored.get(sentosaEventSlug(event.source_url) ?? "");
    return row ? { ...event, source_id: row.source_id } : event;
  });
}

/**
 * Compare the pages with the count the site's own listing gives, so a sitemap
 * that stops naming new events does not read as a quiet month. `held` counts
 * the pages not known to be over.
 */
async function checkAgainstListing(held: number): Promise<void> {
  const html = await fetchJssPage();
  if (html === null) return;
  const placeholders = readJssState<JssState>(html)?.sitecore?.route?.placeholders ?? {};
  const listing = findEventListingComponent(Object.values(placeholders).flat());
  const listed = parseResultCount(listing?.fields?.eventsResults?.resultCount);
  if (listed !== null && listed <= held) return;
  const detail =
    listed === null
      ? "the events page gives no usable resultCount, so the run cannot tell whether the sitemap names every event"
      : `the events page lists ${listed} events and the sitemap's pages hold ${held}, so the sitemap misses some`;
  console.error(`[sentosa] ${detail}`);
  recordStructureWarning({
    source: "sentosa",
    selector: "sitemap event pages against EventListing resultCount",
    detail,
    url: EVENTS_PAGE,
  });
}

/** Store the events of the sitemap's pages, or null when no page gave one. */
async function scrapeEventPages(
  stored: Map<string, StoredRow>,
): Promise<{ found: number; created: number; updated: number } | null> {
  const urls = await fetchEventPageUrls();
  if (urls.length === 0) return null;
  const { pages, gone, unread } = await readEventPages(urls);

  const today = parseSentosaDate(new Date().toISOString());
  const yesterday = new Date(Date.parse(today) - DAY_MS).toISOString();
  const events: ScraperEvent[] = [];
  const unreadable: string[] = [];
  let over = 0;
  for (const page of pages) {
    const event = parseSentosaPage(page.html, page.url);
    if (!event) {
      unreadable.push(page.url);
      continue;
    }
    // The listing can still count an event that ended last night.
    if (event.end_time! < yesterday) over++;
    // The sitemap keeps past events. One that is over is written only to end
    // a stored row the site still shows (a run cut short).
    const row = stored.get(event.source_id);
    const shown = row && (!row.end_time || Date.parse(row.end_time) >= Date.parse(today));
    if (event.end_time! >= today || shown) events.push(event);
  }
  if (unreadable.length > 0) {
    const detail = `${unreadable.length} of ${pages.length} event pages give no event name or no dates`;
    console.error(`[sentosa] ${detail}: ${unreadable.join(", ")}`);
    recordStructureWarning({
      source: "sentosa",
      selector: "__JSS_STATE__ context.pageData.dataSourceFields",
      detail,
      url: unreadable[0],
      sample: unreadable.map((url) => sentosaEventSlug(url) ?? url).join(", "),
    });
  }
  console.log(
    `[sentosa] Sitemap: ${urls.length} event pages, ${pages.length} read, ${events.length} events to store`,
  );
  if (events.length === 0) return null;

  await checkAgainstListing(urls.length - gone - over);
  const { created, updated } = await upsertEvents(withStoredIds(events, stored));
  const seen = pages.flatMap(({ url }) => {
    const slug = sentosaEventSlug(url);
    return slug ? [stored.get(slug)?.source_id ?? slug] : [];
  });
  await reportAbandonedRows("sentosa", new Set(seen), {
    read: urls.length - unread,
    total: urls.length,
    unit: "event pages",
  });
  return { found: events.length, created, updated };
}

/**
 * The sitemap's event pages first. The API and the events page behind it are
 * the fallback for a run in which no event page can be read: the API refuses
 * unsigned requests since at least 2026-09-27, and the events page embeds only
 * its first 9 events.
 */
export async function scrapeSentosa(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  const stored = await loadStoredRows();
  const fromPages = await scrapeEventPages(stored);
  if (fromPages) return fromPages;

  const now = new Date();
  const currentMonth = now.getMonth() + 1; // 1-12
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;

  const [currentEvents, nextEvents] = await Promise.all([
    fetchMonthEvents(currentMonth),
    fetchMonthEvents(nextMonth),
  ]);

  // Deduplicate by id across both months
  const seen = new Set<string>();
  const allEvents: SentosaEvent[] = [];

  for (const ev of [...currentEvents, ...nextEvents]) {
    if (!ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);
    allEvents.push(ev);
  }

  // If API returned events, use them
  if (allEvents.length > 0) {
    const listed: ScraperEvent[] = allEvents.map((ev) => {
      const rawDescription = stripHtml(ev.description ?? "").slice(0, 500) || null;
      const isFree = detectSentosaFreeAdmission(ev.description, ev.eventName);

      const sourceUrl = ev.detailPageUrl
        ? `${BASE_URL}${ev.detailPageUrl.startsWith("/") ? "" : "/"}${ev.detailPageUrl}`
        : null;

      const venueHint = ev.locations?.[0]?.name ?? "";
      const categoryHint = ev.categories?.[0]?.name ?? "";
      const categoryText = [ev.eventName, rawDescription, venueHint, categoryHint]
        .filter(Boolean)
        .join(" ");

      return {
        title: ev.eventName,
        description: rawDescription,
        start_time: parseSentosaDate(ev.startDate),
        end_time: ev.endDate ? parseSentosaDate(ev.endDate) : null,
        category: categorizeEvent(ev.eventName, categoryText),
        _categoryHint: [venueHint, categoryHint].filter(Boolean).join(" "),
        is_free: isFree,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: ev.imageUrl || null,
        source: "sentosa",
        source_id: ev.id,
        source_url: sourceUrl,
      } satisfies ScraperEvent;
    });

    const inserts = withStoredIds(listed, stored);
    console.log(`[sentosa] Total events collected (API): ${inserts.length}`);
    const { created, updated } = await upsertEvents(inserts);
    // Stale-row sweep: P2b (audit 2026-06-21). Runs only after a healthy
    // API scrape — the JSS fallback path (below) is skipped because an API
    // outage means the seen set is unreliable.
    await sweepStaleSentosaRows(new Set(inserts.map((ev) => ev.source_id)));
    return { found: inserts.length, created, updated };
  }

  // API returned nothing — try JSS fallback
  console.log("[sentosa] API returned 0 events — trying JSS page fallback");
  const jssInserts = await scrapeViaJss();

  if (jssInserts.length === 0) {
    console.log("[sentosa] No events found via API or JSS fallback");
    return { found: 0, created: 0, updated: 0 };
  }

  console.log(`[sentosa] Total events collected (JSS fallback): ${jssInserts.length}`);
  const { created, updated } = await upsertEvents(withStoredIds(jssInserts, stored));
  return { found: jssInserts.length, created, updated };
}
