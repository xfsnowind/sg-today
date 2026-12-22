"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  setProvider,
  createGA4Provider,
  setUserProperties,
  trackEvent,
  trackPageView,
} from "@sg-today/analytics";
import { captureInboundAttribution } from "@/lib/attribution";
import { deriveConsentState } from "@/lib/consent-state";

const VISIT_KEY = "sg-today-first-visit";

export function AnalyticsInit() {
  const pathname = usePathname();
  // @next/third-parties' <GoogleAnalytics> injects the gtag config, which
  // sends the ONE initial page_view on load — but it does NOT listen to the
  // client-side router, so SPA navigations (/, /exhibitions, /faq) and locale
  // switches (/ ↔ /zh) previously fired no page_view (#7). Fire it on pathname
  // change, skipping the first run so we don't double-count the initial view.
  // We intentionally key on pathname only, not the querystring: on-page filter
  // / search state (?date=, ?category=, ?search=) already emits dedicated
  // filter_change / view_search_results events, so counting those as page_views
  // would double-instrument and inflate the metric.
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    trackPageView(window.location.href);
  }, [pathname]);

  useEffect(() => {
    setProvider(createGA4Provider());

    // Dev-only race detection (#146): GA4Script loads gtag.js async, so
    // `setProvider` may register the GA4 provider before `window.gtag`
    // exists. Events fired in that gap silently no-op. Schedule a
    // microtask-after-paint check and warn once if gtag is still missing.
    if (process.env.NODE_ENV !== "production") {
      const id = window.setTimeout(() => {
        if (typeof (window as { gtag?: unknown }).gtag === "undefined") {
          // eslint-disable-next-line no-console -- intentional dev warning
          console.warn(
            "[AnalyticsInit] window.gtag is undefined at first event flush — GA4 events fired before gtag.js loads will be lost. Check that GA4Script is mounted in <head> and NEXT_PUBLIC_GA4_MEASUREMENT_ID is set.",
          );
        }
      }, 0);
      // Best-effort cleanup: not strictly necessary because the timeout
      // is short, but keeps the effect tidy if React re-mounts in dev.
      // We intentionally do NOT return this from the outer effect because
      // the outer effect has its own cleanup (event listener removal).
      // Stash on window for hot-reload safety.
      (window as unknown as { __sgTodayAnalyticsInitTimer?: number }).__sgTodayAnalyticsInitTimer =
        id;
    }

    let returningVisitor = false;
    try {
      const first = localStorage.getItem(VISIT_KEY);
      if (first) {
        returningVisitor = true;
      } else {
        localStorage.setItem(VISIT_KEY, new Date().toISOString());
      }
    } catch {
      // localStorage unavailable (private mode, SSR-only) — fall through
    }

    const params = new URLSearchParams(window.location.search);
    const defaultFilter = params.get("date") ?? "today";
    const attribution = captureInboundAttribution();
    const consentState = deriveConsentState();

    setUserProperties({
      returning_visitor: returningVisitor,
      default_filter: defaultFilter,
      consent_state: consentState,
      ...attribution,
    });

    // Event delegation for the SSR-rendered "Browse all" hub grid. Anchors
    // carry `data-browse-all="date" | "category"` and we read the link target
    // from href so this works without re-rendering server-rendered links. The
    // /zh grid links to /zh/events/…; its target is the same as the English one.
    const onBrowseClick = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement | null)?.closest(
        "a[data-browse-all]",
      ) as HTMLAnchorElement | null;
      if (!a) return;
      const linkType = a.dataset.browseAll;
      const target = a.getAttribute("href")?.replace(/^\/(?:zh\/)?events\//, "") ?? "";
      trackEvent("browse_all_click", { link_type: linkType, target });
    };
    document.addEventListener("click", onBrowseClick);
    return () => document.removeEventListener("click", onBrowseClick);
  }, []);
  return null;
}
