import type { AnalyticsProvider } from "./tracker";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export function createGA4Provider(): AnalyticsProvider {
  return {
    trackEvent(name, params) {
      window.gtag?.("event", name, params);
    },
    trackPageView(url) {
      window.gtag?.("event", "page_view", { page_location: url });
    },
    setUserProperties(props) {
      window.gtag?.("set", "user_properties", props);
    },
  };
}
