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
  // gtag sends the page_view of the load, and this effect the one of every
  // client-side navigation and locale switch (#7). It skips the first run, or
  // the load would count twice. It keys on the pathname, not on the query: a
  // filter or a search has events of its own (filter_change,
  // view_search_results) and is no page view.
  //
  // This is right only while "Page changes based on browser history events" is
  // OFF in the GA4 admin (Data streams → Enhanced measurement → Page views →
  // Show advanced settings), as it is since 2026-12-25. With it on, gtag sends
  // a second page_view for each navigation and one for each filter, with the
  // search as typed (#398). No unit test can see that switch: check it with
  // `node scripts/check-ga4-page-views.mjs <measurement id>`.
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
      window.setTimeout(() => {
        if (typeof (window as { gtag?: unknown }).gtag === "undefined") {
          // eslint-disable-next-line no-console -- intentional dev warning
          console.warn(
            "[AnalyticsInit] window.gtag is undefined at first event flush — GA4 events fired before gtag.js loads will be lost. Check that GA4Script is mounted in <head> and NEXT_PUBLIC_GA4_MEASUREMENT_ID is set.",
          );
        }
      }, 0);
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
