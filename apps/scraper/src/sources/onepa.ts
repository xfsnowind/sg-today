import { fetchRecorded } from "../lib/fetch/fetch-recorded.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { pauseBetweenPages } from "../lib/fetch/page-pause.js";
import { reportChosenLimit, reportPageCap, reportPageFailed } from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import type { ScraperEvent } from "@sg-today/types";

const BASE_URL = "https://www.onepa.gov.sg";
const TOKEN_URL = `${BASE_URL}/-api/auth/user/anonymous-token`;
// PageSize 48 is the largest that consistently returns 200 (96 also works but
// brings no clear benefit; >100 starts to 500).
const PAGE_SIZE = 48;
const EVENTS_URL = `${BASE_URL}/-api/carousels/recommendation-commerce-tile?productType=event&tiles=${PAGE_SIZE}&UpcomingEvents=true&page={PAGE}`;
/**
 * A limit we chose and reach every day (`CHOSEN_LIMITS`): the listing had 39 pages, 1,843 events,
 * on 2026-12-22. It comes in the order in which registration closes (`TicketEndDate`, ascending
 * over the six recorded pages), for most events at their end. So the pages past the limit hold what
 * closes later, and each event moves up into reach as the days pass. With 6 pages, half of the
 * events came to the site 4 days before their end and nine in ten within 7 (#733). 20 pages reach
 * about 16 days ahead. All of them would put some 200 more running courses into today's list, which
 * every visitor loads, and could take Supabase past the egress of the free plan (#805 review).
 * `brokenOrder` checks the order.
 */
const MAX_PAGES = 20;

interface OnepaTokenResponse {
  access_token?: string;
}

interface OnepaOutlet {
  Id?: string;
  Name?: string;
  Phone?: string;
  Email?: string;
}

/**
 * A yes/no field that comes in two shapes within one listing walk (#339): in
 * the recorded walk (`tests/fixtures/recorded/onepa/`), pages 1-4 and 6 send
 * `true`/`false`, page 5 sends `1`/`0`.
 */
type OnepaFlag = boolean | 0 | 1;

function flagSet(flag: OnepaFlag | null | undefined): boolean {
  return flag === true || flag === 1;
}

interface OnepaXp {
  Outlet?: OnepaOutlet;
  Venue?: string;
  StartDate?: string | null;
  EndDate?: string | null;
  /** When registration closes. */
  TicketEndDate?: string | null;
  Slug?: string;
  ProductCode?: number;
  CategoriesLevel1?: string[];
  MinPrice?: number;
  MaxPrice?: number;
  Cancelled?: OnepaFlag | null;
  Published?: OnepaFlag;
  Active?: boolean;
  SummaryBox?: string;
  Timezone?: string;
}

interface OnepaItem {
  ID?: string;
  Name?: string;
  Description?: string | null;
  Active?: boolean;
  shareUrl?: string;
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

/**
 * Build the live OnePA detail URL for a list-API item.
 *
 * Why this isn't trivial: the OnePA list API ships TWO different slugs and
 * only one of them actually resolves on the live SPA.
 *
 *   - `xp.Slug` looks like `planet-playlab-tinkerers-44976856` — internal,
 *     uses a numeric trailing ID, and serves a 404 when used as a URL path.
 *     Triple-hyphen artefacts (`youth-network---visit-...`) also appear here.
 *   - `shareUrl` looks like `events/planet-playlab-tinkerers-e44976856` —
 *     plural `events/`, single hyphens, and the trailing ID is prefixed `e`.
 *     This IS the route the OnePA SPA itself uses when you click a card.
 *
 * Prefer `shareUrl` whenever the API provides it (currently every row we've
 * seen). Fall back to reconstructing it from `xp.Slug` + `ProductCode`,
 * normalising hyphen runs and swapping the trailing numeric ID for `e{ID}`.
 * Return null only when neither path is available — better a no-link card
 * than a confidently-broken one.
 */
export function buildSourceUrl(item: OnepaItem): string | null {
  const share = typeof item.shareUrl === "string" ? item.shareUrl.trim() : "";
  if (share) return `${BASE_URL}/${share.replace(/^\/+/, "")}`;

  const productCode = item.xp?.ProductCode;
  if (typeof productCode !== "number" || !Number.isFinite(productCode)) return null;

  const rawSlug = typeof item.xp?.Slug === "string" ? item.xp.Slug : "";
  // Drop the legacy trailing numeric ID (e.g. "-44976856") so we don't end up
  // with both "-44976856-e44976856" tails after reattaching the `e{ID}` form.
  const slugNoId = rawSlug.replace(new RegExp(`-${productCode}$`), "");
  // Collapse 2+ consecutive hyphens (xp.Slug occasionally contains `---`).
  const cleaned = slugNoId.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const base = cleaned ? `${cleaned}-e${productCode}` : `e${productCode}`;
  return `${BASE_URL}/events/${base}`;
}

/** A 200 that is JSON and not the answer we know: the API changed, and an empty page would hide it. */
function reportWrongShape(selector: string, detail: string, url: string): void {
  console.error(`[onepa] ${detail}`);
  recordStructureWarning({ source: "onepa", selector, detail, url });
}

// Both requests record a body that is not JSON as a fetch failure, not as the
// structure warning of `fetchJsonRecorded`.
async function fetchAnonymousToken(): Promise<string | null> {
  const token = await fetchRecorded(
    "onepa",
    TOKEN_URL,
    {
      headers: { Accept: "application/json" },
      record: (failure) => recordListingFailure(failure, "the token request"),
    },
    async (res) => ((await res.json()) as OnepaTokenResponse).access_token ?? null,
  );
  if (token.ok) {
    if (!token.body)
      reportWrongShape("access_token", "the token request answered 200 without a token", TOKEN_URL);
    return token.body;
  }
  const why = token.status ? `request failed: HTTP ${token.status}` : `fetch error: ${token.error}`;
  console.error(`[onepa] anonymous token ${why}`);
  return null;
}

/**
 * Fetch one listing page.
 *
 * Returns `null` when the upstream REJECTED the request (non-OK status or a
 * network/timeout error) or answered with something else than a list, and `[]`
 * only when the page genuinely carried no items. The caller must not treat the
 * two alike: an empty page means end-of-listing, whereas a rejection means our
 * remaining pages are unknown — reporting that as a quiet day is what let
 * heritage sit dead for 41 days.
 */
async function fetchEventsPage(
  token: string,
  page: number,
): Promise<{ items: OnepaItem[]; totalPages: number | null } | null> {
  const url = EVENTS_URL.replace("{PAGE}", String(page));
  const listing = await fetchRecorded(
    "onepa",
    url,
    {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      record: recordListingFailure,
    },
    async (res) => {
      const list = (await res.json()) as OnepaListResponse;
      const totalPages = list.Meta?.TotalPages ?? null;
      if (Array.isArray(list.Items)) return { items: list.Items, totalPages };
      // The page after the last one may leave the list out.
      if (page > (totalPages ?? page)) return { items: [], totalPages };
      reportWrongShape("Items", "listing answered 200 without Items", url);
      return null;
    },
  );
  if (listing.ok) return listing.body;
  const why = listing.status
    ? `HTTP ${listing.status} on page ${page} (${url})`
    : `fetch error on page ${page}: ${listing.error}`;
  console.error(`[onepa] ${why}`);
  return null;
}

/**
 * Where an event is held. `Outlet` is the community club that runs it, and the
 * event can be elsewhere: a light-up bus tour of Tampines West CC starts in
 * Orchard Rd. `Venue` is often only a room ("Studio A"), so both are named.
 */
function placeOf(xp: NonNullable<OnepaItem["xp"]>): string {
  const club = xp.Outlet?.Name?.trim() ?? "";
  const venue = xp.Venue?.trim() ?? "";
  if (!venue || !club) return venue || club;
  return venue.toLowerCase().includes(club.toLowerCase()) ? venue : `${venue} (${club})`;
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
  // A 0 below a higher price is no ticket that anybody can have: it is the rate of toddlers,
  // seniors or residents, or has no reason at all (a pedal boat for hire, 0 to 12). The listing
  // does not say which (#869), so the lowest price is unknown.
  const lowestPrice = minPrice === 0 && maxPrice ? null : minPrice;

  const cancelled = flagSet(xp.Cancelled);
  const venueLabel = xp.Outlet?.Name ?? xp.Venue ?? null;
  // The marker is for a venue: the card reads what follows it as the place.
  const summaryText = stripOnepaHtml(xp.SummaryBox).replace(/^📍\s*/u, "");
  // #405 — most items carry no summary. "(Tampines CC)" alone is no description,
  // so the venue takes the 📍 form that the event card reads (as nlb writes it).
  const place = placeOf(xp);
  const venueOnly = place ? `📍 ${place}` : "";
  const composed =
    summaryText && venueLabel ? `${summaryText} (${venueLabel})` : summaryText || venueOnly;
  const description = composed.length > 0 ? composed.slice(0, 500) : null;

  const sourceUrl = buildSourceUrl(item);

  const title = item.Name;

  return {
    title,
    description,
    start_time: startTime,
    end_time: endTime,
    is_free: isFree,
    is_sold_out: cancelled,
    // #404 — a cancellation is observed, so it is known: without the flag the
    // card said "Sold out" while JSON-LD, the static list and the markdown
    // listed the event as bookable. Not cancelled says nothing about places
    // left, so it stays unknown (no InStock claim), but it is still a reading
    // of the flag and clears a stored cancellation in upsertEvents. A missing
    // or null flag is no reading.
    ...(cancelled && { is_sold_out_known: true }),
    ...(xp.Cancelled != null && { _soldOutObserved: true }),
    price_min: lowestPrice,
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

/**
 * What shows that the pages are not in the order of `TicketEndDate`, or null. Without that order
 * the events past `MAX_PAGES` may never come into reach. An event that a page repeats is no sign
 * of it: the listing moves on when one is added during the walk.
 */
function brokenOrder(pages: OnepaItem[][]): string | null {
  const seen = new Set<string | undefined>();
  let last = "";
  for (const [i, items] of pages.entries()) {
    const page = `page ${i + 1}`;
    const fresh = items.filter((item) => !seen.has(item.ID));
    if (fresh.length === 0) return `${page} has only events of the pages before it`;
    for (const { ID, Name, xp } of fresh) {
      seen.add(ID);
      const closes = xp?.TicketEndDate ?? "";
      if (Number.isNaN(Date.parse(closes))) {
        return `"${Name}" on ${page} has no date in TicketEndDate`;
      }
      if (last && Date.parse(closes) < Date.parse(last)) {
        return `"${Name}" on ${page} closes on ${closes}, before the one in front of it, ${last}`;
      }
      last = closes;
    }
  }
  return null;
}

export const scrapeOnePA = defineSource({
  source: "onepa",
  listing: "partial",
  collect: collectOnePA,
});

async function collectOnePA(): Promise<PartlyCollected | null> {
  const token = await fetchAnonymousToken();
  if (!token) {
    console.warn("[onepa] no token — skipping run");
    return null;
  }

  const pages: OnepaItem[][] = [];
  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];
  const firstPage = EVENTS_URL.replace("{PAGE}", "1");
  let total: number | null = null;
  let warnedOfTotal = false;

  for (let page = 1; ; page++) {
    const listing = await fetchEventsPage(token, page);
    // null = upstream rejected us. Stop rather than spending the remaining
    // page budget on a source that is refusing the request; the failure is
    // already recorded for the digest.
    if (listing === null) {
      reportPageFailed({ source: "onepa", url: firstPage, read: page - 1, total });
      break;
    }
    total = listing.totalPages;
    if (listing.items.length === 0) {
      if (total !== null && page <= total) {
        const detail = `page ${page} of ${total} came back empty, before the listing's last page`;
        reportWrongShape("Items", detail, EVENTS_URL.replace("{PAGE}", String(page)));
      }
      break;
    }

    pages.push(listing.items);
    for (const item of listing.items) {
      if (!item.ID || seen.has(item.ID)) continue;
      const ev = mapItemToEvent(item);
      if (!ev) continue;
      seen.add(item.ID);
      inserts.push(ev);
    }

    const tooSmall = total !== null && page > total;
    if (tooSmall && !warnedOfTotal) {
      warnedOfTotal = true;
      const detail = `page ${page} still has events, and the listing says that it has ${total} pages`;
      reportWrongShape("Meta.TotalPages", detail, EVENTS_URL.replace("{PAGE}", String(page)));
    }
    // The last page the listing names, unless it is full: then the number may be wrong.
    if (total !== null && page >= total && listing.items.length < PAGE_SIZE) break;
    if (page === MAX_PAGES) {
      const walk = { source: "onepa" as const, url: firstPage, read: page };
      const outOfOrder = brokenOrder(pages);
      if (total !== null && total > page && !outOfOrder) reportChosenLimit({ ...walk, total });
      else {
        const risk = outOfOrder && `They may never come into reach: ${outOfOrder}`;
        reportPageCap({ ...walk, total: tooSmall ? null : total }, risk);
      }
      break;
    }
    await pauseBetweenPages();
  }

  // What `mapItemToEvent` returns null for.
  reportMissingFields({
    source: "onepa",
    list: "Items",
    url: firstPage,
    events: pages.flat(),
    fields: {
      ID: (e) => e.ID,
      Name: (e) => e.Name,
      "xp.StartDate": (e) => sgtFromUtcSlot(e.xp?.StartDate),
    },
    nameOf: (e) => e.Name ?? e.ID,
  });

  if (inserts.length === 0) return null;

  return { events: inserts };
}
