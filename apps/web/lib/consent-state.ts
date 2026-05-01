/**
 * Derive a `consent_state` user property for GA4 cohort analysis (#152).
 *
 * Combines two signals:
 *
 * 1. **Region default** — `sg-consent-default` cookie set by `middleware.ts`
 *    based on the visitor's country (`cf-ipcountry`). EU/UK/EEA → `denied`,
 *    SG / RoW → `granted`.
 * 2. **User dismissal** — `sg-today-cookie-notice` localStorage key set
 *    by `<CookieNotice>` to `"dismissed"` when the visitor clicks "Got it".
 *    Clicking that button also calls `gtag('consent','update',{
 *    analytics_storage: 'granted' })`, so a dismissed visitor in a denied
 *    region is effectively `granted` from GA4's POV.
 *
 * Resulting buckets, used as a GA4 user-property string:
 *
 * - `default_granted` — RoW visitor, has not dismissed the notice.
 *   GA4 is granted by default, no upgrade needed.
 * - `default_denied` — EU/UK/EEA visitor, has not dismissed the notice.
 *   GA4 sends Consent Mode v2 cookieless pings only.
 * - `upgraded` — visitor has clicked "Got it" (dismissed the notice).
 *   Covers both:
 *     - RoW visitor who clicked Got it (was granted, now still granted —
 *       we still bucket as upgraded so dismissals are countable).
 *     - EU/UK/EEA visitor who clicked Got it (was denied, now granted via
 *       the Consent Mode update call). This is the canonical upgrade.
 *
 * Returns `"unknown"` only when called outside a browser context (SSR /
 * tests without a `document`).
 */

export const COOKIE_DEFAULT_KEY = "sg-consent-default";
export const NOTICE_STORAGE_KEY = "sg-today-cookie-notice";

export type ConsentState = "default_granted" | "default_denied" | "upgraded" | "unknown";

export function deriveConsentState(): ConsentState {
  if (typeof document === "undefined") return "unknown";

  let dismissed = false;
  try {
    dismissed = localStorage.getItem(NOTICE_STORAGE_KEY) === "dismissed";
  } catch {
    // localStorage unavailable — treat as not dismissed
  }

  const cookieDefault = readCookie(COOKIE_DEFAULT_KEY);

  if (dismissed) {
    // Either RoW visitor acknowledging the notice, or EU/UK visitor who
    // clicked Got it — both end up effectively granted in GA4 because
    // CookieNotice.dismiss() calls `gtag('consent','update', granted)`.
    return "upgraded";
  }

  if (cookieDefault === "denied") return "default_denied";
  if (cookieDefault === "granted") return "default_granted";
  return "unknown";
}

function readCookie(name: string): string | null {
  // Lightweight cookie reader; avoids pulling in a dependency for one key.
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&") + "=([^;]*)"),
  );
  return match ? decodeURIComponent(match[1] ?? "") : null;
}
