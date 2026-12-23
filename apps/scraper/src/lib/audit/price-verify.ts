/**
 * What a live event page says about the price, and whether the `events` row
 * agrees with it. No requests here: `price-verify-io.ts` gets the pages. The
 * per-audit agents of `/sg-today-event-audit` import from both, and so does
 * `scripts/audit-prices.ts`, which reports with `price-report.ts`.
 *
 * The fee-context and free-admission phrases come from
 * `lib/handlers/_price-base.ts` (roadmap I3 + I5), never from a copy here, so
 * the verifier and the scraper read a page the same way.
 */
import {
  AMOUNT,
  FREE_ADMISSION_RE,
  extractJsonLdOffers,
  hasFeeContextBefore,
  toNumber,
} from "../handlers/_price-base.js";
import { extractTicketBlock, parseTicketPrice } from "../handlers/natgallery-ticket.js";

export const PRICE_SOURCES = [
  "esplanade",
  "eventbrite",
  "gbtb",
  "mandai",
  "meetup",
  "natgallery",
  "nlb",
  "nparks",
  "onepa",
  "sentosa",
  "sistic",
  "sportshub",
  "visitsg",
] as const;

export type PriceSource = (typeof PRICE_SOURCES)[number];

export const PRICE_TOLERANCE = 1; // SGD

const DOLLAR_RE = new RegExp(String.raw`\$\s*(${AMOUNT})`, "g");
// Phrases where a $ amount is NOT an event price — used by observeGenericHtml
// to scrub footer/menu noise like "minimum spending of $50".
const PRICE_NOISE_PHRASES_RE =
  /minimum\s+spending|min(?:imum)?\s+order|gift\s+card|(?:from|over|above|under|below)\s+\$\d|prize\s+pool|prize\s+purse|US\$|usd\s*\$|s\$\d{4,}/i;

export interface EventRow {
  id: string;
  source: PriceSource;
  source_id: string | null;
  title: string;
  source_url: string | null;
  ticket_url: string | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  is_free: boolean | null;
  description: string | null;
}

/** The price fields of a row, all that a verdict looks at. */
type DbPrice = Pick<EventRow, "price_min" | "price_max" | "is_free">;

export interface Observed {
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
  isFree: boolean | null;
  notes: string;
}

export type PriceVerdict = "MATCH" | "DB_MISSING" | "DB_WRONG" | "IS_FREE_MISMATCH" | "UNKNOWN";

// ---------- HTML utilities ----------

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&(?:#36|#x24|dollar);/gi, "$$")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The first Event's offers in the page's JSON-LD. The nullable fields are the
 * shape the audit agents import; do not change it without updating them.
 */
export function findJsonLdOffers(
  html: string,
): { min: number | null; max: number | null; currency: string | null } | null {
  const offers = extractJsonLdOffers(html);
  if (!offers) return null;
  return { min: offers.min, max: offers.max, currency: offers.currency };
}

function extractDollarsFromText(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(DOLLAR_RE)) {
    // Skip "$N" amounts immediately preceded by deposit/booking-fee
    // context so the body-fallback path mirrors the context-priced
    // loop's filter. See 2026-06-21 P1a sportshub re-run.
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const n = toNumber(m[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5000) out.push(n);
  }
  return out;
}

function summariseDollars(text: string, maxLen = 120): string {
  // Pull a small slice of the page text around the first $ sign for the notes column.
  const idx = text.search(/\$\s*\d/);
  if (idx === -1) return "";
  const start = Math.max(0, idx - 30);
  const end = Math.min(text.length, idx + 90);
  const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  return slice.length > maxLen ? slice.slice(0, maxLen) + "…" : slice;
}

// ---------- Per-source observers ----------

/** What the verifier reads of `/v3/events/{id}/?expand=ticket_classes,ticket_availability`. */
export interface EventbriteEventJson {
  is_free?: boolean;
  ticket_classes?: Array<{
    donation?: boolean;
    hidden?: boolean;
    cost?: { value?: number; currency?: string };
  }>;
  ticket_availability?: {
    minimum_ticket_price?: { value?: number; currency?: string };
    maximum_ticket_price?: { value?: number; currency?: string };
  };
}

/**
 * `ticket_classes[].cost.value` is the user-visible cost in cents, what the
 * scraper stores (`src/sources/eventbrite.ts`). `ticket_availability` holds
 * fee-inclusive prices (cost + EB service fee, ~5-10%) and is only the fallback
 * for an event without ticket classes. See
 * docs/audits/event/2026-06-21-price-fix-plan.md P0a. Null when the answer
 * holds neither, so the caller goes on to the page.
 */
export function observeEventbriteApi(data: EventbriteEventJson): Observed | null {
  const apiIsFree = data.is_free === true;
  const classes = data.ticket_classes ?? [];
  // Filter: donation tickets (free / pay-what-you-want), hidden tickets
  // (admin-only), zero-cost RSVP rows. For a genuinely free event the
  // entire array is donation/zero-cost.
  const paid = classes.filter((tc) => !tc.donation && !tc.hidden && (tc.cost?.value ?? 0) > 0);

  if (paid.length > 0) {
    const cents = paid.map((tc) => tc.cost!.value as number);
    const minN = Math.min(...cents) / 100;
    const maxN = Math.max(...cents) / 100;
    const cur = paid[0].cost?.currency ?? "SGD";
    return {
      priceMin: minN,
      priceMax: maxN,
      currency: cur,
      isFree: false,
      notes: `EB ticket_classes: ${paid.length} paid tier(s), min=${minN} max=${maxN} cur=${cur}`,
    };
  }

  // No paid tickets — could be free, donation-only, or all-hidden.
  // Trust the top-level is_free flag; classifyPrice() will agree
  // when DB matches.
  if (apiIsFree || classes.length > 0) {
    return {
      priceMin: 0,
      priceMax: 0,
      currency: "SGD",
      isFree: true,
      notes: `EB ticket_classes: ${classes.length} class(es), all donation/hidden/zero — free`,
    };
  }

  // No usable ticket_classes data. Fall back to ticket_availability —
  // these are fee-inclusive numbers (cost + EB service fee), so flag
  // the caveat in `notes` for audit reviewers.
  const ta = data.ticket_availability;
  const taMin = ta?.minimum_ticket_price?.value;
  const taMax = ta?.maximum_ticket_price?.value;
  if (taMin != null) {
    const minN = taMin / 100;
    const maxN = taMax != null ? taMax / 100 : minN;
    const cur = ta?.minimum_ticket_price?.currency ?? ta?.maximum_ticket_price?.currency ?? "SGD";
    return {
      priceMin: minN,
      priceMax: maxN,
      currency: cur,
      isFree: minN === 0 && maxN === 0 ? true : false,
      notes: `EB ticket_availability: min=${minN} max=${maxN} cur=${cur} (fee-inclusive — ticket_classes unavailable)`,
    };
  }
  return null;
}

/**
 * The Eventbrite page, for a run without an API key or an API answer. Its
 * JSON-LD `offers` are fee-inclusive too, so this is best-effort.
 */
export function observeEventbriteHtml(html: string): Observed | null {
  const offers = findJsonLdOffers(html);
  if (offers) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: offers.min === 0 && offers.max === 0 ? true : null,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""} (fee-inclusive — no API key)`,
    };
  }
  return observeGenericHtml(html);
}

export function observeMeetupHtml(html: string): Observed | null {
  // JSON-LD first
  const offers = findJsonLdOffers(html);
  if (offers) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: (offers.min === 0 && offers.max === 0) || offers.min === null ? true : null,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }
  // feeSettings block: "feeSettings":{"amount":"5","currency":"SGD","accepts":"PAYPAL"...}
  const feeMatch =
    /"feeSettings"\s*:\s*\{[^}]*"amount"\s*:\s*"?(\d+(?:\.\d+)?)"?[^}]*"currency"\s*:\s*"([A-Z]{3})"/i.exec(
      html,
    );
  if (feeMatch) {
    const amount = Number.parseFloat(feeMatch[1]);
    return {
      priceMin: amount,
      priceMax: amount,
      currency: feeMatch[2],
      isFree: amount === 0,
      notes: `feeSettings ${amount} ${feeMatch[2]}`,
    };
  }
  return observeGenericHtml(html);
}

export function observeSisticHtml(html: string): Observed | null {
  const priceMeta =
    /<meta\s+property=["']product:price:amount["']\s+content=["']([^"']+)["']/i.exec(html);
  const currencyMeta =
    /<meta\s+property=["']product:price:currency["']\s+content=["']([^"']+)["']/i.exec(html);
  if (priceMeta) {
    const n = Number.parseFloat(priceMeta[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: currencyMeta?.[1] ?? "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }
  const fromMatch = /From\s+SGD\s+(\d+(?:\.\d+)?)/i.exec(html);
  if (fromMatch) {
    const n = Number.parseFloat(fromMatch[1]);
    return {
      priceMin: n,
      priceMax: null,
      currency: "SGD",
      isFree: n === 0,
      notes: `"From SGD ${n}" string`,
    };
  }
  // Inline JSON in __NEXT_DATA__ / window.__INITIAL_STATE__: look for "minPrice", "lowPrice", "fromPrice"
  const inlineMatch =
    /"(?:minPrice|lowPrice|fromPrice|priceFrom|minimumPrice|price)"\s*:\s*"?(\d+(?:\.\d+)?)"?/i.exec(
      html,
    );
  if (inlineMatch) {
    const n = Number.parseFloat(inlineMatch[1]);
    if (Number.isFinite(n) && n > 0) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: false,
        notes: `inline JSON price=${n}`,
      };
    }
  }
  return observeGenericHtml(html);
}

export function observeNatGalleryHtml(html: string): Observed | null {
  const block = extractTicketBlock(html);
  if (block) {
    const lower = block.toLowerCase();
    const isFree = /\bfree\b|complimentary|no charge/.test(lower) && !/\$/.test(block);
    const parsed = parseTicketPrice(block);
    if (parsed) {
      return {
        priceMin: parsed.min,
        priceMax: parsed.max,
        currency: parsed.currency,
        isFree: parsed.min === 0,
        notes: `Ticket block: ${block.slice(0, 90)}`,
      };
    }
    if (isFree) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `Ticket block: ${block.slice(0, 90)}`,
      };
    }
  }
  return observeGenericHtml(html);
}

export function observeNparksHtml(html: string): Observed | null {
  // The hero "cost" pill: <div class="event-card-type-cost"><p>... <span>$XX</span></p></div>
  // or <span>Free</span>. There can be many instances on the page (sidebar
  // cross-promo); the FIRST occurrence is the current event's own pill.
  const match = /<div[^>]*event-card-type-cost[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (match) {
    const text = match[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/\bfree\b/i.test(text) && !/\$/.test(text)) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: `event-card-type-cost: ${text.slice(0, 80)}`,
      };
    }
    const dollar = Array.from(text.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)).map((m) =>
      Number.parseFloat(m[1]),
    );
    if (dollar.length > 0) {
      return {
        priceMin: Math.min(...dollar),
        priceMax: Math.max(...dollar),
        currency: "SGD",
        isFree: false,
        notes: `event-card-type-cost: ${text.slice(0, 80)}`,
      };
    }
  }
  return observeGenericHtml(html);
}

export function observeGenericHtml(html: string): Observed | null {
  // Try JSON-LD offers first (cheap win for any schema.org-tagged page)
  const offers = findJsonLdOffers(html);
  if (offers && (offers.min != null || offers.max != null)) {
    return {
      priceMin: offers.min,
      priceMax: offers.max,
      currency: offers.currency ?? "SGD",
      isFree: offers.min === 0 && offers.max === 0,
      notes: `JSON-LD offers ${offers.min ?? "?"}–${offers.max ?? "?"} ${offers.currency ?? ""}`,
    };
  }

  // Try meta property tags first — many CMS-driven pages expose product:price.
  const priceMetaMatch =
    /<meta\s+(?:property|name)=["'](?:product:price:amount|og:price:amount)["']\s+content=["']([^"']+)["']/i.exec(
      html,
    );
  if (priceMetaMatch) {
    const n = Number.parseFloat(priceMetaMatch[1]);
    if (Number.isFinite(n)) {
      return {
        priceMin: n,
        priceMax: n,
        currency: "SGD",
        isFree: n === 0,
        notes: `meta product:price:amount=${n}`,
      };
    }
  }

  const text = stripHtml(html);

  // Look for price expressed with explicit currency context (S$, SGD, "Price",
  // "Fee", "Tickets") — these are far more reliable than bare $ signs which
  // often live in footer copy ("minimum spending of $50").
  //
  // A `hasFeeContextBefore` guard (see 2026-06-21 P1a sportshub re-run)
  // skips hits whose 40-char left window indicates a fee/deposit
  // context, so "non-refundable fee of S$10 per item" no longer
  // pollutes the min for thekallang.com.sg pages.
  const contextHits: number[] = [];
  for (const m of text.matchAll(
    /(?:S\$|SGD\s*\$?|\bPrice\b\s*[:-]?\s*S?\$?|\bFee\b\s*[:-]?\s*S?\$?|\bTickets?\b\s*[:-]?\s*\$?\s*from\s*S?\$?|\bFrom\b\s*S?\$\s*|\bAdmission\s*[:-]?\s*S?\$?|\bCost\s*[:-]?\s*S?\$?)\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*S?\$?\s*(\d+(?:\.\d+)?))?/gi,
  )) {
    if (m.index !== undefined && hasFeeContextBefore(text, m.index)) continue;
    const a = Number.parseFloat(m[1]);
    const b = m[2] != null ? Number.parseFloat(m[2]) : null;
    if (Number.isFinite(a) && a >= 1 && a <= 5000) contextHits.push(a);
    if (b != null && Number.isFinite(b) && b >= 1 && b <= 5000) contextHits.push(b);
  }

  if (contextHits.length > 0) {
    const min = Math.min(...contextHits);
    const max = Math.max(...contextHits);
    return {
      priceMin: min,
      priceMax: max,
      currency: "SGD",
      isFree: false,
      notes: `Context-priced: ${summariseDollars(text)}`,
    };
  }

  const dollars = extractDollarsFromText(text);
  const isFree = FREE_ADMISSION_RE.test(text);
  const noisy = PRICE_NOISE_PHRASES_RE.test(text);

  if (dollars.length === 0 || noisy) {
    if (isFree) {
      return {
        priceMin: 0,
        priceMax: 0,
        currency: "SGD",
        isFree: true,
        notes: noisy
          ? "Free signal; $ amounts present but only in noise phrases (footer/min-spend)"
          : "Free signal in body, no $ amount",
      };
    }
    return {
      priceMin: null,
      priceMax: null,
      currency: null,
      isFree: null,
      notes: noisy
        ? "No clear price context; only footer/min-spend $ amounts found"
        : "No $ amount and no free signal found",
    };
  }

  const min = Math.min(...dollars);
  const max = Math.max(...dollars);
  const slice = summariseDollars(text);
  return {
    priceMin: min,
    priceMax: max,
    currency: "SGD",
    isFree: min === 0 && max === 0,
    notes: `Body $ (no context match): ${slice}`,
  };
}

/** The sources whose page has a price format of its own. Every other page is read by `observeGenericHtml`. */
export const HTML_OBSERVERS: Partial<Record<PriceSource, (html: string) => Observed | null>> = {
  eventbrite: observeEventbriteHtml,
  meetup: observeMeetupHtml,
  sistic: observeSisticHtml,
  natgallery: observeNatGalleryHtml,
  nparks: observeNparksHtml,
};

// ---------- Verdict logic ----------

export function classifyPrice(event: DbPrice, observed: Observed | null): PriceVerdict {
  if (!observed) return "UNKNOWN";

  const dbHasPrice = event.price_min != null || event.price_max != null;
  const obsHasPrice = observed.priceMin != null || observed.priceMax != null;

  // Special case: DB says event is free, observed has no price signal at all.
  // For sources whose pages legitimately have no $ on the page (e.g. NLB free
  // programmes), this should count as MATCH — both agree there is no fee.
  if (!obsHasPrice && observed.isFree == null && event.is_free === true && !dbHasPrice) {
    return "MATCH";
  }

  // No price info anywhere → UNKNOWN unless DB clearly says is_free or observed
  // says is_free, in which case compare the boolean.
  if (!obsHasPrice && observed.isFree == null) return "UNKNOWN";

  // is_free comparison takes priority for the obvious free/paid divide.
  const dbIsFree = event.is_free === true;
  const obsIsFree = observed.isFree === true;
  if (dbIsFree !== obsIsFree && observed.isFree != null) {
    // Only flag mismatch if there's a clear signal — observed.isFree == null is "unknown".
    if (dbIsFree && obsHasPrice && (observed.priceMin ?? 0) > 0) return "IS_FREE_MISMATCH";
    if (obsIsFree && dbHasPrice && ((event.price_min ?? 0) > 0 || (event.price_max ?? 0) > 0))
      return "IS_FREE_MISMATCH";
  }

  // Both sides agree the event is free (e.g. NParks pill says "Free", DB has
  // is_free=true with null prices). Count as MATCH.
  if (obsIsFree && dbIsFree && observed.priceMin === 0 && observed.priceMax === 0 && !dbHasPrice) {
    return "MATCH";
  }

  if (!dbHasPrice && obsHasPrice && !(observed.priceMin === 0 && observed.priceMax === 0)) {
    return "DB_MISSING";
  }

  if (dbHasPrice && obsHasPrice) {
    const dbMin = event.price_min ?? event.price_max ?? 0;
    const dbMax = event.price_max ?? event.price_min ?? 0;
    const obsMin = observed.priceMin ?? observed.priceMax ?? 0;
    const obsMax = observed.priceMax ?? observed.priceMin ?? 0;
    const minDiff = Math.abs(dbMin - obsMin);
    const maxDiff = Math.abs(dbMax - obsMax);
    if (minDiff <= PRICE_TOLERANCE && maxDiff <= PRICE_TOLERANCE) return "MATCH";
    return "DB_WRONG";
  }

  if (!dbHasPrice && !obsHasPrice) {
    // Both have no numeric price; rely on is_free agreement.
    if (observed.isFree === true && event.is_free === true) return "MATCH";
    if (observed.isFree === true && event.is_free !== true) return "IS_FREE_MISMATCH";
    return "UNKNOWN";
  }

  return "UNKNOWN";
}
