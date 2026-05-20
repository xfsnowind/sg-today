import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { SGTODAY_UA } from "../lib/fetch.js";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.onepa.gov.sg";
const TOKEN_URL = `${BASE_URL}/-api/auth/user/anonymous-token`;
// PageSize 48 is the largest that consistently returns 200 (96 also works but
// brings no clear benefit; >100 starts to 500). 6 pages = up to 288 events,
// which covers OnePA's ~daily inflow with comfortable headroom.
const EVENTS_URL = `${BASE_URL}/-api/carousels/recommendation-commerce-tile?productType=event&tiles=48&UpcomingEvents=true&page={PAGE}`;
const MAX_PAGES = 6;

interface OnepaTokenResponse {
  access_token?: string;
}

interface OnepaOutlet {
  Id?: string;
  Name?: string;
  Phone?: string;
  Email?: string;
}

interface OnepaXp {
  Outlet?: OnepaOutlet;
  Venue?: string;
  StartDate?: string | null;
  EndDate?: string | null;
  Slug?: string;
  CategoriesLevel1?: string[];
  MinPrice?: number;
  MaxPrice?: number;
  Cancelled?: number;
  Published?: number;
  Active?: boolean;
  SummaryBox?: string;
  Timezone?: string;
}

interface OnepaItem {
  ID?: string;
  Name?: string;
  Description?: string | null;
  Active?: boolean;
  xp?: OnepaXp;
}

interface OnepaListResponse {
  Meta?: { Page?: number; PageSize?: number; TotalCount?: number; TotalPages?: number };
  Items?: OnepaItem[];
}

/**
 * OnePA's `/-api/...` endpoints encode SGT wall-clock time with a `+00:00`
 * offset (the embedded `Timezone: "8.0"` field is the source of truth).
 * Rewrite the offset to `+08:00` without shifting the hour, so downstream
 * consumers see a correct SGT ISO timestamp.
 */
export function sgtFromUtcSlot(input: string | null | undefined): string | null {
  if (typeof input !== "string" || input.length < 16) return null;
  const m = input.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)(Z|[+-]\d{2}:\d{2})?$/,
  );
  if (!m) return null;
  return `${m[1]}+08:00`;
}

const HTML_ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

export function stripOnepaHtml(html: string | null | undefined): string {
  if (!html) return "";
  let out = html.replace(/<[^>]+>/g, " ");
  for (const [entity, replacement] of Object.entries(HTML_ENTITIES)) {
    out = out.split(entity).join(replacement);
  }
  return out.replace(/\s+/g, " ").trim();
}

async function fetchAnonymousToken(): Promise<string | null> {
  try {
    const res = await fetch(TOKEN_URL, {
      headers: { "User-Agent": SGTODAY_UA, Accept: "application/json" },
    });
    if (!res.ok) {
      console.warn(`[onepa] anonymous token request failed: HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as OnepaTokenResponse;
    return body.access_token ?? null;
  } catch (err) {
    console.error(`[onepa] anonymous token fetch error: ${err}`);
    return null;
  }
}

async function fetchEventsPage(token: string, page: number): Promise<OnepaItem[]> {
  const url = EVENTS_URL.replace("{PAGE}", String(page));
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": SGTODAY_UA,
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      console.warn(`[onepa] HTTP ${res.status} on page ${page}`);
      return [];
    }
    const body = (await res.json()) as OnepaListResponse;
    return body.Items ?? [];
  } catch (err) {
    console.error(`[onepa] fetch error on page ${page}: ${err}`);
    return [];
  }
}

function mapItemToEvent(item: OnepaItem): ScraperEvent | null {
  const xp = item.xp;
  if (!item.ID || !item.Name || !xp) return null;

  const startTime = sgtFromUtcSlot(xp.StartDate);
  if (!startTime) return null;
  const endTime = sgtFromUtcSlot(xp.EndDate);

  const minPrice = typeof xp.MinPrice === "number" ? xp.MinPrice : null;
  const maxPrice = typeof xp.MaxPrice === "number" ? xp.MaxPrice : null;
  // OnePA's new API gives a trustworthy price (unlike the old /pacesapi
  // listing, which always returned 0). min===0 && max===0 means free.
  const isFree = minPrice === 0 && maxPrice === 0;

  const cancelled = xp.Cancelled === 1;
  const venueLabel = xp.Outlet?.Name ?? xp.Venue ?? null;
  const summaryText = stripOnepaHtml(xp.SummaryBox);
  const composed = venueLabel ? `${summaryText} (${venueLabel})`.trim() : summaryText;
  const description = composed.length > 0 ? composed.slice(0, 500) : null;

  const slug = xp.Slug;
  const sourceUrl = slug ? `${BASE_URL}/event/${slug}` : null;

  const title = item.Name;
  const category = categorizeEvent(title, description, isFree, "onepa", minPrice, maxPrice);

  return {
    title,
    description,
    start_time: startTime,
    end_time: endTime,
    category,
    is_free: isFree,
    is_sold_out: cancelled,
    price_min: minPrice,
    price_max: maxPrice,
    currency: "SGD",
    ticket_url: sourceUrl,
    image_url: null,
    source: "onepa",
    source_id: item.ID,
    source_url: sourceUrl,
    raw_date_text: xp.StartDate ?? null,
    review_status: null,
  };
}

export async function scrapeOnePA(): Promise<{ found: number; created: number; updated: number }> {
  const token = await fetchAnonymousToken();
  if (!token) {
    console.warn("[onepa] no token — skipping run");
    return { found: 0, created: 0, updated: 0 };
  }

  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];

  for (let page = 1; page <= MAX_PAGES; page++) {
    const items = await fetchEventsPage(token, page);
    if (items.length === 0) break;

    for (const item of items) {
      if (!item.ID || seen.has(item.ID)) continue;
      const ev = mapItemToEvent(item);
      if (!ev) continue;
      seen.add(item.ID);
      inserts.push(ev);
    }
  }

  if (inserts.length === 0) return { found: 0, created: 0, updated: 0 };

  const { created, updated } = await upsertEvents(inserts);
  return { found: inserts.length, created, updated };
}
