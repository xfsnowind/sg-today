import { fetchRecorded } from "../lib/fetch/fetch-recorded.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import { onSaleColumnEnabled } from "../lib/onsale/on-sale-column.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { reportMissingFields } from "../lib/health/missing-fields.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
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
async function fetchEventsPage(token: string, page: number): Promise<OnepaItem[] | null> {
  const url = EVENTS_URL.replace("{PAGE}", String(page));
  const items = await fetchRecorded(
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
      if (Array.isArray(list.Items)) return list.Items;
      // The page after the last one may leave the list out.
      if (page > (list.Meta?.TotalPages ?? page)) return [];
      reportWrongShape("Items", "listing answered 200 without Items", url);
      return null;
    },
  );
  if (items.ok) return items.body;
  const why = items.status
    ? `HTTP ${items.status} on page ${page} (${url})`
    : `fetch error on page ${page}: ${items.error}`;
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
    // or null flag is no reading. The column is behind the #60 flag, as in
    // eventbrite, luma and sistic: a pre-migration schema rejects the batch.
    ...(cancelled && onSaleColumnEnabled() && { is_sold_out_known: true }),
    ...(xp.Cancelled != null && { _soldOutObserved: true }),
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

  const listed: OnepaItem[] = [];
  const seen = new Set<string>();
  const inserts: ScraperEvent[] = [];

  for (let page = 1; page <= MAX_PAGES; page++) {
    const items = await fetchEventsPage(token, page);
    // null = upstream rejected us. Stop rather than spending the remaining
    // page budget on a source that is refusing the request; the failure is
    // already recorded for the digest.
    if (items === null) break;
    if (items.length === 0) break;

    listed.push(...items);
    for (const item of items) {
      if (!item.ID || seen.has(item.ID)) continue;
      const ev = mapItemToEvent(item);
      if (!ev) continue;
      seen.add(item.ID);
      inserts.push(ev);
    }
  }

  // What `mapItemToEvent` returns null for.
  reportMissingFields({
    source: "onepa",
    list: "Items",
    url: EVENTS_URL.replace("{PAGE}", "1"),
    events: listed,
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
