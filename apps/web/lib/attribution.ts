/**
 * Inbound attribution capture.
 *
 * `home-client.tsx updateURL()` rebuilds the query string from a fresh
 * `URLSearchParams()` on every filter change, which strips `utm_*`,
 * `gclid`, and `fbclid`. We catch them on first load and persist to
 * sessionStorage so subsequent GA4 events still have attribution context.
 *
 * ## Attribution semantics: last-touch within session, no cross-session memory
 *
 * Storage layer: **sessionStorage**, keyed `sg-today-attribution`. Browsers
 * scope sessionStorage to a single tab + browser session; closing the tab
 * (or restarting the browser, on most platforms) wipes the value. We
 * deliberately do NOT use localStorage or a long-lived cookie, so we never
 * persist attribution across visits.
 *
 * Within a single session:
 *
 * - Each new arrival URL with `utm_*` / `gclid` / `fbclid` params **fully
 *   overwrites** the stored attribution object (see `setItem` in
 *   `captureInboundAttribution()` — we do NOT merge with prior params).
 * - This is **last-touch wins**: if a visitor arrives via Twitter
 *   (`utm_source=twitter`), navigates internally, then opens a Telegram
 *   link in the same tab (`utm_source=telegram`), every subsequent GA4
 *   event in that session is attributed to Telegram.
 * - URLs without any of the tracked params are ignored (`readStored()`
 *   returns the existing stored object), so internal navigation never
 *   clobbers attribution.
 *
 * Across sessions:
 *
 * - **First-touch is intentionally NOT preserved.** A visitor who arrives
 *   via Twitter on Monday and then types `sgtoday.sg` directly on Tuesday
 *   reports as `(direct)` on Tuesday — not Twitter.
 * - Rationale: SG Today is a free non-commercial site with no signup, no
 *   paid acquisition, and no MTA / multi-touch attribution model worth
 *   building around. The UTM data we surface is for **session-level**
 *   "where did this engagement come from" reporting in GA4 (e.g. "this
 *   Telegram broadcast drove N event_card_clicks today"). Cross-visit
 *   first-touch would require localStorage + a join-key for returning
 *   visitors, which crosses our PDPA "minimum collection" line.
 * - GA4's own session model uses last-non-direct-click attribution by
 *   default; our last-touch-within-session behaviour is consistent with
 *   that, so the per-event UTM dimensions agree with GA4's session
 *   source/medium dimensions.
 *
 * Tests / dashboards relying on these params should treat them as
 * **session-scoped, last-touch-wins, no cross-visit persistence**.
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
