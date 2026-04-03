export interface AnalyticsProvider {
  trackEvent(name: string, params?: Record<string, unknown>): void;
  trackPageView(url: string): void;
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
