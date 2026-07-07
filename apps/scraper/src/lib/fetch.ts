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

// Node's undici fetch has NO default timeout: a server that accepts the
// connection but never sends a response body leaves the awaiting scraper hung
// indefinitely, which (via Promise.allSettled in the orchestrator) stalls the
// whole scraper group and suppresses the digest. Every politeFetch therefore
// carries an abort timeout. Override per-call with `timeoutMs`, or globally
// with SCRAPER_FETCH_TIMEOUT_MS; set `timeoutMs: 0` to opt out.
const DEFAULT_TIMEOUT_MS = 15000;

function resolveTimeoutMs(explicit?: number): number {
  if (typeof explicit === "number") return explicit;
  const fromEnv = Number(process.env.SCRAPER_FETCH_TIMEOUT_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_TIMEOUT_MS;
}

export interface PoliteFetchOptions extends RequestInit {
  acceptHtml?: boolean;
  acceptJson?: boolean;
  /** Abort timeout in ms. Defaults to SCRAPER_FETCH_TIMEOUT_MS or 15000. 0 disables. */
  timeoutMs?: number;
}

/**
 * fetch() wrapper that always sends an identifying User-Agent, a sensible
 * Accept-Language, and an abort timeout. Use this in every scraper instead of
 * bare fetch(). A caller-supplied `signal` is merged with the timeout signal
 * (whichever fires first aborts the request).
 */
export function politeFetch(url: string, opts: PoliteFetchOptions = {}): Promise<Response> {
  const { acceptHtml, acceptJson, headers, signal, timeoutMs, ...rest } = opts;
  const accept = acceptJson
    ? "application/json, */*"
    : acceptHtml
      ? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      : "*/*";

  const ms = resolveTimeoutMs(timeoutMs);
  const timeoutSignal = ms > 0 ? AbortSignal.timeout(ms) : undefined;
  const finalSignal =
    signal && timeoutSignal ? AbortSignal.any([signal, timeoutSignal]) : (signal ?? timeoutSignal);

  return fetch(url, {
    ...rest,
    ...(finalSignal ? { signal: finalSignal } : {}),
    headers: {
      "User-Agent": SGTODAY_UA,
      Accept: accept,
      "Accept-Language": "en-US,en;q=0.9",
      ...(headers as Record<string, string> | undefined),
    },
  });
}
