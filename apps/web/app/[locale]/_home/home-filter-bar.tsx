import type { RefObject } from "react";
import { CategoryTabs } from "@/components/category-tabs";
import { DatePills } from "@/components/date-pills";
import { DateRangePicker } from "@/components/date-range-picker";
import { MobileFilters } from "@/components/mobile-filters";
import type { DateRange } from "@/lib/date-range";
import { dateViewOf, presetOf, rangeOf, type FilterPatch, type HomeFilters } from "./home-filters";

/**
 * The strip under the nav: a row of selects on a phone, pills and tabs from
 * `sm` up. `sentinelRef` marks the line above it (see `useStickyEngaged`).
 */
export function HomeFilterBar({
  filters,
  count,
  onApply,
  onApplyRange,
  sentinelRef,
}: {
  filters: HomeFilters;
  /**
   * Shown on the active date control ("Today · 78"), not as a line of its own
   * above the filters (audit #121, revised per WIG).
   */
  count: number;
  onApply: (patch: FilterPatch) => void;
  onApplyRange: (range: DateRange) => void;
  sentinelRef: RefObject<HTMLDivElement | null>;
}) {
  const { category } = filters;
  const dateView = dateViewOf(filters.when);
  const range = rangeOf(filters.when);
  return (
    <>
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      <div className="sticky top-14 z-40 bg-white/90 backdrop-blur-md border-b border-[var(--color-border)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-10 py-2 sm:py-4">
          <div className="sm:hidden">
            <MobileFilters
              date={presetOf(filters.when)}
              category={category}
              onDateChange={(date) => onApply({ date })}
              onCategoryChange={(next) => onApply({ category: next })}
              count={count}
              range={range}
              onRangeChange={onApplyRange}
            />
          </div>
          <div className="hidden sm:block space-y-3">
            {/* Issue #45: the range trigger renders INSIDE the pill row via
                DatePills' trailing slot, directly after the presets — a
                dashed "custom" sibling rather than an orphan pushed to the
                far edge of the strip. DatePills reserves its width in the
                overflow measurement, so pills collapse into "More" first. */}
            <DatePills
              active={dateView === "range" ? null : dateView}
              onChange={(date) => onApply({ date })}
              count={count}
              trailing={
                <DateRangePicker
                  value={range}
                  onChange={onApplyRange}
                  i18nNamespace="dateRange"
                  analyticsPrefix="date_range"
                  count={count}
                  disablePast
                  maxAheadDays={30}
                  triggerVariant="pill"
                  showPresets={false}
                />
              }
            />
            <CategoryTabs active={category} onChange={(next) => onApply({ category: next })} />
          </div>
        </div>
      </div>
    </>
  );
}
