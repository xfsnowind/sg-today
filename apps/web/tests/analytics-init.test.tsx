import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

// gtag sends the page_view of the load only (marketing audit #7), as long as its
// history events are off in the GA4 admin (#398). So AnalyticsInit must fire
// trackPageView when the pathname changes, but not on the first mount.

const { trackPageView, trackEvent } = vi.hoisted(() => ({
  trackPageView: vi.fn(),
  trackEvent: vi.fn(),
}));
vi.mock("@sg-today/analytics", () => ({
  setProvider: vi.fn(),
  createGA4Provider: () => ({}),
  setUserProperties: vi.fn(),
  trackEvent,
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

// The "Browse all" grid reports its target as the path after /events/. Since
// #352 the /zh grid links to /zh/events/…, and the reported target must be the
// same one the English grid reports.
describe("AnalyticsInit browse_all_click target", () => {
  beforeEach(() => trackEvent.mockClear());

  it.each([
    ["/events/today/music", "en"],
    ["/zh/events/today/music", "zh"],
  ])("reports today/music for %s (%s)", (href) => {
    render(<AnalyticsInit />);
    const { getByRole } = render(
      <a href={href} data-browse-all="category">
        Music
      </a>,
    );
    getByRole("link").click();
    expect(trackEvent).toHaveBeenCalledWith("browse_all_click", {
      link_type: "category",
      target: "today/music",
    });
  });
});
