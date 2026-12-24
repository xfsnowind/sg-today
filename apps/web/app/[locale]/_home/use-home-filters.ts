import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { trackEvent } from "@sg-today/analytics";
import { isSmViewport } from "@/lib/breakpoints";
import type { DateRange } from "@/lib/date-range";
import { useHydrated, useRenderSearchParams, useUrlState } from "@/lib/url-state";
import { dateViewOf, homeQueryString, readHomeFilters, selectRange } from "./home-filters";
import type { FilterPatch, HomeFilters } from "./home-filters";

function reportChange(type: "date" | "category", from: string, to: string) {
  trackEvent("filter_change", {
    filter_type: type,
    old_value: from,
    new_value: to,
    device: isSmViewport() ? "desktop" : "mobile",
  });
}

interface HomeFiltersOptions {
  /** What the route sets, as on /events/weekend/music. */
  initial: FilterPatch;
  mockDate: string | undefined;
  /** Runs when a date, range or category is picked, before the URL is written. */
  onFilterUsed: () => void;
}

/**
 * The home page's filters and the only writer of their URL. One user action is
 * one call here, one new `HomeFilters` value, one URL write and one
 * `filter_view`: two setters per click once put the old view back in the
 * address bar (#98).
 */
export function useHomeFilters({ initial, mockDate, onFilterUsed }: HomeFiltersOptions) {
  const pathname = usePathname();
  // The nav's search box owns `?search=` (issue #30), so the URL is its state.
  const search = useRenderSearchParams().get("search") ?? "";

  // What the visitor picked, over what the URL opened. Kept apart because a
  // click can land while the page hydrates, before the URL's filters are in:
  // it must win for its own axis and leave the other one to the URL.
  const [opened] = useUrlState((params) => readHomeFilters(params, initial));
  const [picked, setPicked] = useState<Partial<HomeFilters>>({});
  // `picked` with the clicks that no render has shown yet.
  const clicked = useRef(picked);
  const filters = useMemo<HomeFilters>(() => ({ ...opened, ...picked }), [opened, picked]);

  // The view the last action left, for the next one to build on. Render's
  // `filters` is behind it when two actions land before a render.
  const latest = useRef(filters);
  useLayoutEffect(() => {
    latest.current = filters;
  }, [filters]);

  /**
   * What the next action builds on. While the page hydrates, `filters` holds the
   * build's defaults and only the address bar has the view that was opened (#524).
   * It leaves a default out, so an earlier click counts over what it says.
   */
  const live = useHydrated();
  function current(): HomeFilters {
    if (live) return latest.current;
    const params = new URLSearchParams(window.location.search);
    return { ...readHomeFilters(params, initial), ...clicked.current };
  }

  /**
   * Native `replaceState`, not `router.replace`: a filter change is
   * querystring-only, and two overlapping router transitions (the nav's
   * debounced search and a category click) commit in either order on next
   * >=15.5.21, the later one erasing the earlier one's params.
   * `useSearchParams` follows native history calls.
   */
  function writeUrl(shown: HomeFilters, term: string) {
    const qs = homeQueryString(shown, term, mockDate);
    const url = qs ? `${pathname}?${qs}` : pathname;
    window.history.replaceState(null, "", url);
    // AnalyticsInit sends a page_view only when the pathname changes (#7).
    trackEvent("filter_view", {
      page_location: window.location.origin + url,
      filter_date: dateViewOf(shown.when),
      filter_category: shown.category,
    });
  }

  function pick(patch: Partial<HomeFilters>) {
    latest.current = { ...current(), ...patch };
    clicked.current = { ...clicked.current, ...patch };
    setPicked(clicked.current);
    onFilterUsed();
    // The search from the address bar, not from this render: the nav may have
    // written a new one that React has not rendered yet.
    writeUrl(latest.current, new URLSearchParams(window.location.search).get("search") ?? "");
  }

  return {
    filters,
    search,
    /** A preset, a category, or both in one click. A preset replaces any range. */
    apply({ date, category }: FilterPatch) {
      const patch: Partial<HomeFilters> = {};
      if (date !== undefined) {
        reportChange("date", dateViewOf(current().when), date);
        patch.when = { kind: "preset", date };
      }
      if (category !== undefined) {
        reportChange("category", current().category, category);
        patch.category = category;
      }
      pick(patch);
    },
    /** The picker reports its own open, apply, clear and cancel. */
    applyRange(range: DateRange) {
      pick({ when: selectRange(current().when, range) });
    },
    clearSearch() {
      writeUrl(current(), "");
    },
  };
}
