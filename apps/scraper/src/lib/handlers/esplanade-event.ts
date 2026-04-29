/**
 * Esplanade detail-page extraction helpers.
 *
 * Esplanade's `/whats-on` listing is fully client-rendered (no events visible
 * in server HTML), so we use a sitemap + per-event JSON-LD pipeline modelled
 * on NatGallery's. Detail pages embed a `<script type="application/ld+json">`
 * Event block with name/startDate/endDate/image/description, but unlike the
 * standard NatGallery shape:
 *
 *   - dates use the US-format string "6/25/2026 12:00:00 AM +08:00" instead
 *     of the ISO/+08:00 form, so we parse them with a dedicated helper
 *   - the offers/price field is missing — price lives in body prose like
 *     "Tickets from $52.20" and we lift it via a labelled regex
 *
 * Sitemap URLs are filtered to `/whats-on/<year>/<slug>` shape; festival/
 * series subpaths (`/whats-on/festivals-and-series/...`) are also accepted.
 */

const URL_RE =
  /^https:\/\/www\.esplanade\.com\/whats-on\/(?:festivals-and-series\/[^/]+\/)?\d{4}\/[a-z0-9-]+\/?$/i;

export function isEsplanadeEventUrl(url: string): boolean {
  return URL_RE.test(url);
}

/**
 * Filter a sitemap URL list to detail-page event URLs whose year segment is
 * the current year or later — anything older is past content and would 404
 * occurrences if scraped.
 */
export function filterEsplanadeEventUrls(urls: string[], minYear: number): string[] {
  const yearRe = /\/whats-on\/(?:festivals-and-series\/[^/]+\/)?(\d{4})\/[a-z0-9-]+/i;
  return urls.filter((u) => {
    if (!isEsplanadeEventUrl(u)) return false;
    const m = yearRe.exec(u);
    if (!m) return false;
    const year = Number.parseInt(m[1], 10);
    return Number.isFinite(year) && year >= minYear;
  });
}

/**
 * Parse Esplanade's US-format date string with explicit timezone offset.
 *
 *   "6/25/2026 12:00:00 AM +08:00"  → "2026-06-25T00:00:00.000+08:00"
 *   "12/3/2026 7:30:00 PM +08:00"   → "2026-12-03T19:30:00.000+08:00"
 *
 * Returns the ISO timestamp or null on parse failure.
 */
export function parseEsplanadeDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)\s*([+-]\d{1,2}):?(\d{2})$/i,
    );
  if (!m) return null;

  const month = Number.parseInt(m[1], 10);
  const day = Number.parseInt(m[2], 10);
  const year = Number.parseInt(m[3], 10);
  let hour = Number.parseInt(m[4], 10);
  const minute = Number.parseInt(m[5], 10);
  const second = Number.parseInt(m[6], 10);
  const meridiem = m[7].toUpperCase();
  const tzHours = m[8];
  const tzMinutes = m[9];

  if (meridiem === "PM" && hour !== 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;

  if (
    !Number.isFinite(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const sign = tzHours.startsWith("-") ? "-" : "+";
  const absH = tzHours.replace(/[+-]/, "").padStart(2, "0");
  return (
    `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` +
    `T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:` +
    `${String(second).padStart(2, "0")}.000${sign}${absH}:${tzMinutes}`
  );
}

/**
 * Extract a ticket price from an Esplanade detail page.
 *
 * Esplanade renders prices as "Tickets from $52.20" in the body, near a
 * `#tickets-and-prices` anchor. Multiple occurrences may be present (mobile
 * + desktop layouts) — we just take the smallest non-negative `Tickets from`
 * amount and treat it as `min`. No range info is exposed in the visible
 * panel, so `min === max`.
 */
const PRICE_LABEL_RE = /Tickets?\s+from\s+\$\s*(\d+(?:\.\d+)?)/gi;

export function extractEsplanadePrice(
  html: string,
): { min: number; max: number; currency: string } | null {
  if (!html) return null;
  const numbers: number[] = [];
  for (const m of html.matchAll(PRICE_LABEL_RE)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n) && n > 0 && n <= 5000) numbers.push(n);
  }
  if (numbers.length === 0) return null;
  const min = Math.min(...numbers);
  return { min, max: min, currency: "SGD" };
}
