export interface AnalyticsProvider {
  trackEvent(name: string, params?: Record<string, unknown>): void;
  trackPageView(url: string): void;
  setUserProperties?(props: Record<string, unknown>): void;
}

let provider: AnalyticsProvider | null = null;

export function setProvider(p: AnalyticsProvider) {
  provider = p;
}

export function trackEvent(name: string, params?: Record<string, unknown>) {
  provider?.trackEvent(name, params ? sanitizeParams(params) : params);
}

const TITLE_KEYS = new Set(["event_title"]);
const SEARCH_KEYS = new Set(["search_term", "from_search"]);
const TITLE_MAX = 100;
// Strip personal data from search terms before they hit GA4. Users sometimes
// paste contact info into the search box; that's PII we don't want stored in
// analytics. In order: emails, 8+ digit runs, an NRIC/FIN (check letter
// optional, since it is computed from the digits; matched even inside a longer
// word, as no ordinary word holds a letter and seven digits), and a Singapore
// phone number split by a space or a dash (3/6/8/9 first, so `2025-2026` stays).
const PII_PATTERNS = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  /\b\d{8,}\b/g,
  /[STFGM]\d{7}(?!\d)[A-Z]?/gi,
  /\b[3689]\d{3}[\s-]\d{4}\b/g,
];

function sanitizeParams(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string") {
      if (TITLE_KEYS.has(k)) {
        out[k] = v.length > TITLE_MAX ? v.slice(0, TITLE_MAX) : v;
        continue;
      }
      if (SEARCH_KEYS.has(k)) {
        let s = v;
        for (const p of PII_PATTERNS) s = s.replace(p, "[redacted]");
        out[k] = s.length > TITLE_MAX ? s.slice(0, TITLE_MAX) : s;
        continue;
      }
    }
    out[k] = v;
  }
  return out;
}

export function trackPageView(url: string) {
  provider?.trackPageView(url);
}

/**
 * Set GA4 user_properties for cohort analysis. No-op when no provider is
 * registered (SSR / pre-init / consent denied).
 */
export function setUserProperties(props: Record<string, unknown>) {
  provider?.setUserProperties?.(props);
}
