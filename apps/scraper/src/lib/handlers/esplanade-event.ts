/**
 * Esplanade detail-page extraction helpers — URL filtering and date parsing.
 *
 * Esplanade's `/whats-on` listing is fully client-rendered (no events visible
 * in server HTML), so we use a sitemap + per-event JSON-LD pipeline modelled
 * on NatGallery's. Detail pages embed a `<script type="application/ld+json">`
 * Event block with name/startDate/endDate/image/description, but dates use
 * the US-format string "6/25/2026 12:00:00 AM +08:00" instead of the
 * ISO/+08:00 form, so we parse them with a dedicated helper.
 *
 * Sitemap URLs are filtered to `/whats-on/<year>/<slug>` shape; festival/
 * series subpaths (`/whats-on/festivals-and-series/...`) are also accepted.
 *
 * Price extraction lives in `esplanade-price.ts` — separated because the
 * canonical Esplanade price signal is a multi-tier <th>Price</th> table,
 * not "Tickets from $X" prose.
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
