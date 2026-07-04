import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

// Marketing-audit #7: @next/third-parties' <GoogleAnalytics> does NOT fire a
// page_view on client-side navigation — it only injects the gtag config (which
// sends the ONE initial page_view on load). So SPA route + locale changes went
// uncounted. AnalyticsInit must fire trackPageView on pathname change, but NOT
// on first mount (that would double-count the initial gtag page_view).

const { trackPageView } = vi.hoisted(() => ({ trackPageView: vi.fn() }));
vi.mock("@sg-today/analytics", () => ({
  setProvider: vi.fn(),
  createGA4Provider: () => ({}),
  setUserProperties: vi.fn(),
  trackEvent: vi.fn(),
  trackPageView,
}));
vi.mock("@/lib/attribution", () => ({ captureInboundAttribution: () => ({}) }));
vi.mock("@/lib/consent-state", () => ({ deriveConsentState: () => "default_granted" }));

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { AnalyticsInit } from "@/components/analytics-init";

describe("AnalyticsInit SPA page_view (#7)", () => {
  beforeEach(() => {
    trackPageView.mockClear();
    pathname = "/";
  });

  it("does not fire page_view on first mount (gtag already sent it)", () => {
    render(<AnalyticsInit />);
    expect(trackPageView).not.toHaveBeenCalled();
  });

  it("fires page_view when the pathname changes (route / locale navigation)", () => {
    const { rerender } = render(<AnalyticsInit />);
    expect(trackPageView).not.toHaveBeenCalled();
    pathname = "/exhibitions";
    rerender(<AnalyticsInit />);
    expect(trackPageView).toHaveBeenCalledTimes(1);
  });
});
