import { redactUrl, type AnalyticsProvider } from "./tracker";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

// gtag.js adds the page URL to every event it sends. When that URL has a
// search to redact, the event names the redacted URL itself, so the search as
// typed never goes out with an event that names no URL of its own.
function withRedactedLocation(params?: Record<string, unknown>) {
  const here = window.location.href;
  const safe = redactUrl(here);
  return safe === here ? params : { page_location: safe, ...params };
}

export function createGA4Provider(): AnalyticsProvider {
  return {
    trackEvent(name, params) {
      window.gtag?.("event", name, withRedactedLocation(params));
    },
    trackPageView(url) {
      window.gtag?.("event", "page_view", { page_location: url });
    },
    setUserProperties(props) {
      window.gtag?.("set", "user_properties", props);
    },
  };
}
