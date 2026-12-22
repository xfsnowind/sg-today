import { redactUrl, type AnalyticsProvider } from "./tracker";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

// The referrer gtag.js puts on a hit: the URL before its last History API
// change, which it records in the dataLayer, else document.referrer.
function gtagReferrer(): string {
  const layer = (window as { dataLayer?: unknown[] }).dataLayer ?? [];
  for (let i = layer.length - 1; i >= 0; i--) {
    const entry = layer[i] as Record<string, unknown> | null;
    if (entry?.event === "gtm.historyChange-v2" && typeof entry["gtm.oldUrl"] === "string") {
      return entry["gtm.oldUrl"];
    }
  }
  return document.referrer;
}

// gtag.js adds the page URL and the referrer to every event it sends. When
// either has a search to redact, the app's event names the redacted URL
// itself; a URL the event names of its own, already redacted, wins. gtag.js's
// own hits (its first page_view, history page views, user_engagement,
// enhanced measurement) still carry the URL as typed.
function withRedactedUrls(params?: Record<string, unknown>) {
  const urls: Record<string, string> = {};
  const here = window.location.href;
  if (redactUrl(here) !== here) urls.page_location = redactUrl(here);
  const from = gtagReferrer();
  if (redactUrl(from) !== from) urls.page_referrer = redactUrl(from);
  return Object.keys(urls).length ? { ...urls, ...params } : params;
}

export function createGA4Provider(): AnalyticsProvider {
  return {
    trackEvent(name, params) {
      window.gtag?.("event", name, withRedactedUrls(params));
    },
    trackPageView(url) {
      window.gtag?.("event", "page_view", withRedactedUrls({ page_location: url }));
    },
    setUserProperties(props) {
      window.gtag?.("set", "user_properties", props);
    },
  };
}
