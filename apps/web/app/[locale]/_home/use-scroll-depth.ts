import { useEffect } from "react";
import { trackEvent } from "@sg-today/analytics";
import { dateViewOf, rangeOf, type HomeFilters } from "./home-filters";

const MILESTONES = [25, 50, 75, 100];

/**
 * Reports each scroll milestone once per view. A range is a view of its own,
 * and so is each other range: changing its bounds arms the milestones again
 * (review F8).
 */
export function useScrollDepth(filters: HomeFilters) {
  const dateView = dateViewOf(filters.when);
  const { from, to } = rangeOf(filters.when);
  const { category } = filters;
  useEffect(() => {
    const reported = new Set<number>();
    const onScroll = () => {
      const docHeight = document.documentElement.scrollHeight;
      const viewport = window.innerHeight;
      if (docHeight <= viewport) return;
      const percent = Math.round(((window.scrollY + viewport) / docHeight) * 100);
      for (const milestone of MILESTONES) {
        if (percent >= milestone && !reported.has(milestone)) {
          reported.add(milestone);
          trackEvent("scroll_depth", { percent: milestone, date_filter: dateView, category });
        }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [dateView, from, to, category]);
}
