/**
 * Derive a `consent_state` GA4 user property for cohort analysis (#152) from
 * two signals:
 *
 * 1. **Region default** — `sg-consent-default` cookie set by `middleware.ts`
 *    from `cf-ipcountry`. EU/UK/EEA → `denied`, SG / RoW → `granted`.
 * 2. **User dismissal** — `sg-today-cookie-notice` localStorage set to
 *    `"dismissed"` by `<CookieNotice>` on "Got it", which also calls
 *    `gtag('consent','update',{ analytics_storage: 'granted' })` — so a
 *    dismissed visitor in a denied region is `granted` from GA4's POV.
 *
 * Buckets: `default_granted` (RoW, not dismissed); `default_denied` (EU/UK/EEA,
 * not dismissed — Consent Mode v2 cookieless pings only); `upgraded` (dismissed
 * — the canonical case is a denied-region visitor granted via the update call,
 * but an already-granted RoW dismissal buckets here TOO so dismissals stay
 * countable). `"unknown"` only outside a browser (SSR / tests with no
 * `document`).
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
    // Dismissal wins over region: CookieNotice.dismiss() has already called
    // `gtag('consent','update', granted)`, so either region is granted in GA4.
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
