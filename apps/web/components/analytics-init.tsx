"use client";

import { useEffect } from "react";
import { setProvider, createGA4Provider, setUserProperties, trackEvent } from "@sg-today/analytics";
import { captureInboundAttribution } from "@/lib/attribution";

const VISIT_KEY = "sg-today-first-visit";

export function AnalyticsInit() {
  useEffect(() => {
    setProvider(createGA4Provider());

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

    setUserProperties({
      returning_visitor: returningVisitor,
      default_filter: defaultFilter,
      ...attribution,
    });

    // Event delegation for the SSR-rendered "Browse all" hub grid. Anchors
    // carry `data-browse-all="date" | "category"` and we read the link target
    // from href so this works without re-rendering server-rendered links.
    const onBrowseClick = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement | null)?.closest(
        "a[data-browse-all]",
      ) as HTMLAnchorElement | null;
      if (!a) return;
      const linkType = a.dataset.browseAll;
      const target = a.getAttribute("href")?.replace(/^\/events\//, "") ?? "";
      trackEvent("browse_all_click", { link_type: linkType, target });
    };
    document.addEventListener("click", onBrowseClick);
    return () => document.removeEventListener("click", onBrowseClick);
  }, []);
  return null;
}
