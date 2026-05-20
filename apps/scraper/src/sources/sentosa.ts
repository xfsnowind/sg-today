import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { parseSentosaDate } from "../lib/handlers/sentosa.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { EventInsert } from "@sg-today/types";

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
  code: number;
  success: boolean;
  data: {
    resultCount: number;
    events: SentosaEvent[];
  };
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

async function fetchMonthEvents(month: number): Promise<SentosaEvent[]> {
  try {
    const res = await fetch(APIM_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Ocp-Apim-Subscription-Key": APIM_KEY,
      },
      body: JSON.stringify({
        pageNumber: 1,
        pageSize: 9,
        language: "en",
        month,
        featuredEventID: "",
      }),
    });

    if (!res.ok) {
      console.warn(`[sentosa] HTTP ${res.status} for month ${month}`);
      return [];
    }

    const data = (await res.json()) as SentosaResponse;
    if (!data.success || !data.data?.events) {
      console.warn(`[sentosa] Unexpected response for month ${month}:`, data.code);
      return [];
    }

    console.log(
      `[sentosa] Month ${month}: ${data.data.events.length} events (total: ${data.data.resultCount})`,
    );
    return data.data.events;
  } catch (err) {
    console.error(`[sentosa] Fetch error for month ${month}: ${err}`);
    return [];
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

async function scrapeViaJss(): Promise<EventInsert[]> {
  try {
    const res = await fetch(EVENTS_PAGE, { headers: BROWSER_HEADERS });
    if (!res.ok) {
      console.warn(`[sentosa] JSS fallback — HTTP ${res.status}`);
      return [];
    }
    const html = await res.text();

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
    console.log(`[sentosa] JSS fallback — found ${events.length} events`);

    const inserts: EventInsert[] = [];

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
      const descLower = (rawDescriptionHtml ?? "").toLowerCase();
      const isFree = descLower.includes("free") || descLower.includes("complimentary");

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
        is_free: isFree,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: imageUrl,
        source: "sentosa",
        source_id: sourceId,
        source_url: sourceUrl,
      } satisfies EventInsert);
    }

    return inserts;
  } catch (err) {
    console.error(`[sentosa] JSS fallback error: ${err}`);
    return [];
  }
}

export async function scrapeSentosa(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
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
    const inserts: EventInsert[] = allEvents.map((ev) => {
      const rawDescription = stripHtml(ev.description ?? "").slice(0, 500) || null;
      const descLower = (ev.description ?? "").toLowerCase();
      const isFree = descLower.includes("free") || descLower.includes("complimentary");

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
        is_free: isFree,
        is_sold_out: false,
        ticket_url: sourceUrl,
        image_url: ev.imageUrl || null,
        source: "sentosa",
        source_id: ev.id,
        source_url: sourceUrl,
      } satisfies EventInsert;
    });

    console.log(`[sentosa] Total events collected (API): ${inserts.length}`);
    const { created, updated } = await upsertEvents(inserts);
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
  const { created, updated } = await upsertEvents(jssInserts);
  return { found: jssInserts.length, created, updated };
}
