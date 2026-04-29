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
  provider?.trackEvent(name, params);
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
