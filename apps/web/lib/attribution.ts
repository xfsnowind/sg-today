/**
 * Inbound attribution capture.
 *
 * `home-client.tsx updateURL()` rebuilds the query string from a fresh
 * `URLSearchParams()` on every filter change, which strips `utm_*`,
 * `gclid`, and `fbclid`. We catch them on first load and persist to
 * sessionStorage so subsequent GA4 events still have attribution context.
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
 * Read attribution params from `window.location.search` on first arrival
 * and persist them to sessionStorage. No-op on subsequent calls within
 * the same session unless new attribution params arrive (later visits
 * within the session win — last-touch attribution per session).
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
    // No new attribution — return whatever's already stored from the start
    // of this session.
    return readStored();
  }

  try {
    sessionStorage.setItem(KEY, JSON.stringify(incoming));
  } catch {
    // sessionStorage unavailable — silently fall back to returning the
    // current request's params without persistence.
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
