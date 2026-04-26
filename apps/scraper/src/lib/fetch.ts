/**
 * Centralized fetch helpers for all scrapers.
 *
 * IMPORTANT — User-Agent policy:
 * Per the legal compliance audit (docs/legal-compliance-audit.md), every outbound
 * scraper request MUST identify itself with a real contact URL/email. This is the
 * single highest-leverage good-faith signal under Singapore's Computer Misuse Act
 * 1993 and most ToS regimes. Spoofing a Chrome User-Agent is the *worst* practice
 * — it removes accountability, defeats robots.txt user-agent matching, and makes
 * any "not authorized" challenge harder to defend.
 *
 * Set OVERRIDE via SCRAPER_USER_AGENT env var if a specific source requires
 * a custom UA (rare; document the reason in the calling scraper).
 */

const DEFAULT_UA = "SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)";

export const SGTODAY_UA = process.env.SCRAPER_USER_AGENT || DEFAULT_UA;

export interface PoliteFetchOptions extends RequestInit {
  acceptHtml?: boolean;
  acceptJson?: boolean;
}

/**
 * fetch() wrapper that always sends an identifying User-Agent and sensible
 * Accept-Language. Use this in every scraper instead of bare fetch().
 */
export function politeFetch(url: string, opts: PoliteFetchOptions = {}): Promise<Response> {
  const { acceptHtml, acceptJson, headers, ...rest } = opts;
  const accept = acceptJson
    ? "application/json, */*"
    : acceptHtml
      ? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      : "*/*";

  return fetch(url, {
    ...rest,
    headers: {
      "User-Agent": SGTODAY_UA,
      Accept: accept,
      "Accept-Language": "en-US,en;q=0.9",
      ...(headers as Record<string, string> | undefined),
    },
  });
}
