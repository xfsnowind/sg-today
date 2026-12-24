import { fetchJsonRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportBudgetCap } from "../lib/health/budget-cap.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { isSentosaDay, parseSentosaDate, parseSentosaEnd } from "../lib/handlers/sentosa.js";
import { supabase } from "../lib/store/supabase.js";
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
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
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

// Sentosa's JSS payload comes in two shapes:
//   - legacy: `item.fields.eventName.value` (Sitecore JSS field wrapper)
//   - 2026: `item.eventName` (flat). Audit 2026-04-29 found the live
//     site only emits the flat shape; we read both for safety.
const jssId = (item: JssEventItem) => item.id ?? item.fields?.eventId?.value;
const jssTitle = (item: JssEventItem) =>
  item.fields?.eventName?.value?.trim() ??
  item.fields?.title?.value?.trim() ??
  item.eventName?.trim() ??
  item.title?.trim();
const jssStart = (item: JssEventItem) =>
  firstString(item.fields?.startDate?.value ?? item.startDate);
const jssEnd = (item: JssEventItem) => firstString(item.fields?.endDate?.value ?? item.endDate);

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

    const inserts: ScraperEvent[] = [];

    for (const item of events) {
      const f = item.fields ?? {};
      const sourceId = jssId(item);
      const title = jssTitle(item);
      const startRaw = jssStart(item);
      if (!sourceId || !title || !startRaw) continue; // `reportMissingFields` names it.

      const rawDescriptionHtml = f.description?.value ?? item.description ?? null;
      const rawDescription = rawDescriptionHtml
        ? stripHtml(rawDescriptionHtml).slice(0, 500)
        : null;
      const isFree = detectSentosaFreeAdmission(rawDescriptionHtml, title);

      const endRaw = jssEnd(item);
      const startTime = parseSentosaDate(startRaw, title);
      if (startTime === null) continue; // The digest names it.
      const endTime = endRaw ? parseSentosaEnd(endRaw, title) : null;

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

      inserts.push({
        title,
        description: rawDescription,
        start_time: startTime,
        end_time: endTime,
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
    const inserts: ScraperEvent[] = allEvents.flatMap((ev) => {
      if (!ev.eventName || !ev.startDate) return []; // `reportMissingFields` names it.
      const startTime = parseSentosaDate(ev.startDate, ev.eventName);
      if (startTime === null) return []; // The digest names it.
      const rawDescription = stripHtml(ev.description ?? "").slice(0, 500) || null;
      const isFree = detectSentosaFreeAdmission(ev.description, ev.eventName);

      const sourceUrl = ev.detailPageUrl
        ? `${BASE_URL}${ev.detailPageUrl.startsWith("/") ? "" : "/"}${ev.detailPageUrl}`
        : null;

      const venueHint = ev.locations?.[0]?.name ?? "";
      const categoryHint = ev.categories?.[0]?.name ?? "";

      return {
        title: ev.eventName,
        description: rawDescription,
        start_time: startTime,
        end_time: ev.endDate ? parseSentosaEnd(ev.endDate, ev.eventName) : null,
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
