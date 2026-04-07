import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { stripHtmlTags } from "../lib/html-utils.js";
import type { EventInsert } from "@sg-today/types";

const APIM_URL = "https://apim.sentosa.com.sg/event/v1/eventlisting";
const APIM_KEY = "26789059376f45f887c4ecea04fab146";
const BASE_URL = "https://www.sentosa.com.sg";
const EVENTS_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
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

function stripHtml(html: string): string {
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

function parseSentosaDate(raw: string): string {
  // "2026-04-01T00:00:00" — treat as SGT (+08:00)
  if (!raw) return new Date().toISOString();
  try {
    const d = new Date(`${raw}+08:00`);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch {
    // ignore
  }
  return new Date().toISOString();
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
}

interface JssComponent {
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

function findEventListingComponent(components: JssComponent[]): JssComponent | null {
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
      const title =
        f.eventName?.value?.trim() ?? f.title?.value?.trim() ?? null;
      if (!title) continue;

      const sourceId = item.id ?? f.eventId?.value ?? title.toLowerCase().replace(/\s+/g, "-");
      const rawDescription =
        f.description?.value
          ? stripHtml(f.description.value).slice(0, 500)
          : null;
      const descLower = (f.description?.value ?? "").toLowerCase();
      const isFree = descLower.includes("free") || descLower.includes("complimentary");

      const startTime = f.startDate?.value ? parseSentosaDate(f.startDate.value) : new Date().toISOString();
      const endTime = f.endDate?.value ? parseSentosaDate(f.endDate.value) : null;

      const imageUrl =
        f.image?.src ?? f.imageUrl?.value ?? null;

      const detailPath =
        f.ctaLink?.href ?? f.detailPageUrl?.value ?? null;
      const sourceUrl = detailPath
        ? `${BASE_URL}${detailPath.startsWith("/") ? "" : "/"}${detailPath}`
        : null;

      const venueHint = f.locations?.[0]?.fields?.name?.value ?? "";
      const categoryHint = f.categories?.[0]?.fields?.name?.value ?? "";
      const categoryText = [title, rawDescription, venueHint, categoryHint].filter(Boolean).join(" ");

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
