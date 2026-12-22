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
const URL_KEYS = new Set(["page_location"]);
const TITLE_MAX = 100;
// Strip personal data from search terms before they hit GA4. Users sometimes
// paste contact info into the search box; that's PII we don't want stored in
// analytics. The term is NFKC-folded first, so full-width input from an IME
// matches too. In order: emails, an email cut short at the end of the term
// (see below), 8+ digit runs, an NRIC/FIN (check letter optional, since it is
// computed from the digits; matched even inside a longer word, as no ordinary
// word holds a letter and seven digits; a space, dot or dash inside it only
// counts at a word start, so `events 1234567` stays), a Singapore phone number
// split into 4-4 by any run of spaces, dots or dashes (3/6/8/9 first, so
// `2025-2026` stays), and a +65 number grouped any way.
// The search box sends its text after a 300 ms pause, so four catch PII cut
// short at the end of the term: an email before its domain has a dot (also
// `music@esplanade`, which looks the same), an NRIC letter with 5 or 6 digits
// (inside a word too, like the full one), and a phone number's first 5 to 7
// digits, unbroken, split after the fourth, or after +65. A postal code such as
// `S138617` or `618956` ending a search looks the same and goes too.
const SEP = String.raw`[\s.\u2010-\u2015-]`;
const END = String.raw`(?=\s*$)`;
// An email's local part is a whole run of email characters, since `@` ends it.
// So each email pattern matches the run with the `@` part optional, and
// redactEmail keeps a run with no `@` part: the scan then moves past a run in
// one step, which keeps a long term linear (retrying from every position in the
// run cost 15.6 s on 100,000 characters). The partial email starts where a run
// starts, as before. No lookbehind: Safari/iOS 16.0-16.3, in browserslist,
// throw a SyntaxError on it.
const EMAIL_PATTERNS = [
  /[\w.+-]+(?:@[\w-]+\.[\w.-]+)?/g,
  new RegExp(String.raw`[\w.+-]+(?:@[\w.-]*${END})?`, "g"),
];
const redactEmail = (run: string) => (run.includes("@") ? "[redacted]" : run);
const PII_PATTERNS = [
  /\b\d{8,}\b/g,
  new RegExp(String.raw`(?:[STFGM]|\b[STFGM]${SEP})\d{7}(?!\d)(?:[A-Z]|${SEP}[A-Z]\b)?`, "gi"),
  new RegExp(String.raw`\b[3689]\d{3}${SEP}+\d{4}(?!\d)`, "g"),
  new RegExp(String.raw`\+65${SEP}*[3689](?:${SEP}*\d){7}(?!\d)`, "g"),
  new RegExp(String.raw`(?:[STFGM]|\b[STFGM]${SEP})\d{5,6}${END}`, "gi"),
  new RegExp(String.raw`\b[3689]\d{3}${SEP}*\d{1,3}${END}`, "g"),
  new RegExp(String.raw`\+65${SEP}*[3689](?:${SEP}*\d){4,6}${END}`, "g"),
];

function redactPii(term: string): string {
  let s = term.normalize("NFKC");
  for (const p of EMAIL_PATTERNS) s = s.replace(p, redactEmail);
  for (const p of PII_PATTERNS) s = s.replace(p, "[redacted]");
  return s;
}

// The search box keeps its text in the page URL as ?search=, so a URL bound
// for GA4 gets every search value redacted like a search term. Only those
// values are rewritten; every other byte of the URL is kept.
export function redactUrl(url: string): string {
  const query = /\?([^#]*)/.exec(url);
  if (!query) return url;
  const pairs = query[1].split("&").map((pair) => {
    const value = new URLSearchParams(pair).get("search");
    if (value === null) return pair;
    const safe = redactPii(value);
    if (safe === value) return pair;
    return `${pair.slice(0, pair.indexOf("="))}=${new URLSearchParams({ v: safe }).toString().slice(2)}`;
  });
  return url.slice(0, query.index + 1) + pairs.join("&") + url.slice(query.index + query[0].length);
}

function sanitizeParams(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string") {
      if (TITLE_KEYS.has(k)) {
        out[k] = v.length > TITLE_MAX ? v.slice(0, TITLE_MAX) : v;
        continue;
      }
      if (SEARCH_KEYS.has(k)) {
        const s = redactPii(v);
        out[k] = s.length > TITLE_MAX ? s.slice(0, TITLE_MAX) : s;
        continue;
      }
      if (URL_KEYS.has(k)) {
        out[k] = redactUrl(v);
        continue;
      }
    }
    out[k] = v;
  }
  return out;
}

export function trackPageView(url: string) {
  provider?.trackPageView(redactUrl(url));
}

/**
 * Set GA4 user_properties for cohort analysis. No-op when no provider is
 * registered (SSR / pre-init / consent denied).
 */
export function setUserProperties(props: Record<string, unknown>) {
  provider?.setUserProperties?.(props);
}
