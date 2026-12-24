import { useEffect, useRef } from "react";
import { trackEvent } from "@sg-today/analytics";

// `sticky_filter_engaged` fires once per tab, however many filters are flipped
// while the strip is pinned (audit #141).
let engagedReported = false;

/**
 * Reports the first filter used while the filter strip is pinned under the
 * nav, not just sitting inline at the top (audit #141). `sentinelRef` goes on
 * an element right above the strip: once that has scrolled out of view, the
 * strip is pinned.
 */
export function useStickyEngaged() {
  const pinned = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) pinned.current = !entry.isIntersecting;
      },
      { threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function markEngaged() {
    if (engagedReported || !pinned.current) return;
    engagedReported = true;
    trackEvent("sticky_filter_engaged", {});
  }

  return { sentinelRef, markEngaged };
}
