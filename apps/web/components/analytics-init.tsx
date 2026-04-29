"use client";

import { useEffect } from "react";
import { setProvider, createGA4Provider, setUserProperties } from "@sg-today/analytics";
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
  }, []);
  return null;
}
