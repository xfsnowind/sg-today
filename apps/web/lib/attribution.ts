/**
 * Inbound attribution capture: **session-scoped, last-touch-wins, no
 * cross-visit persistence.**
 *
 * Why capture at all: the home page's `homeQueryString()` rebuilds the query
 * string from a fresh `URLSearchParams()` on every filter change, stripping
 * `utm_*` / `gclid` / `fbclid`. We grab them on first load so later GA4 events
 * keep attribution context.
 *
 * Storage is **sessionStorage** (`sg-today-attribution`) — tab+session scoped,
 * wiped on tab close. Deliberately NOT localStorage or a long-lived cookie, so
 * attribution never survives a visit.
 *
 * Within a session, each arrival URL carrying tracked params **fully
 * overwrites** the stored object (no merge) — last-touch wins: Twitter arrival
 * → internal nav → Telegram link in the same tab means every later GA4 event
 * is attributed to Telegram. URLs with no tracked params leave the stored
 * value alone, so internal navigation never clobbers it.
 *
 * **First-touch is intentionally NOT preserved across sessions**: a Monday
 * Twitter visitor who types `sgtoday.sg` on Tuesday reports as `(direct)`.
 * Rationale: free non-commercial site, no signup, no paid acquisition, no MTA
 * model worth building; UTM is only for session-level "where did this
 * engagement come from" reporting. Cross-visit first-touch would need
 * localStorage + a returning-visitor join key, crossing our PDPA
 * "minimum collection" line. GA4's own default is last-non-direct-click, so
 * per-event UTM dimensions agree with GA4's session source/medium.
 */

const KEY = "sg-today-attribution";

const PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "fbclid",
] as const;

export type AttributionParams = Partial<Record<(typeof PARAMS)[number], string>>;

/**
 * Read attribution params from `window.location.search` and persist to
 * sessionStorage. A call with no tracked params leaves the stored value intact.
 */
export function captureInboundAttribution(): AttributionParams {
  if (typeof window === "undefined") return {};

  const url = new URLSearchParams(window.location.search);
  const incoming: AttributionParams = {};
  for (const key of PARAMS) {
    const value = url.get(key);
    if (value) incoming[key] = value;
  }

  if (Object.keys(incoming).length === 0) {
    return readStored();
  }

  try {
    sessionStorage.setItem(KEY, JSON.stringify(incoming));
  } catch {
    // sessionStorage unavailable — return this request's params unpersisted.
  }
  return incoming;
}

export function getInboundAttribution(): AttributionParams {
  return readStored();
}

function readStored(): AttributionParams {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return {};
    return JSON.parse(raw) as AttributionParams;
  } catch {
    return {};
  }
}
