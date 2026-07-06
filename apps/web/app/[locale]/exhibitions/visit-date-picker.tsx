"use client";

import { DateRangePicker, type DateRange } from "@/components/date-range-picker";

export type VisitRange = DateRange;

/**
 * Exhibitions visit-date picker — thin wrapper around the shared
 * <DateRangePicker> (extracted for issue #45 so the home page reuses the
 * same draft-pattern popover). Keeps the original `exhibitions.visitDate`
 * copy and the `visit_date_*` analytics event names unchanged.
 *
 * Same tap-tap range calendar as the home picker, with the per-surface
 * differences kept:
 * - presets stay (this page has no date-pill row — they're the only fast
 *   path) and reflect straight onto the calendar;
 * - no disablePast/maxAheadDays bounds — recent-past visit windows stay
 *   pickable (Recently ended archive) and long-run exhibitions have no
 *   30-day horizon; the calendar floor is the legacy today−30d;
 * - "chip" trigger skin, matching the exhibition filter chips.
 */
export function VisitDatePicker({
  value,
  onChange,
}: {
  value: VisitRange;
  onChange: (r: VisitRange) => void;
}) {
  return (
    <DateRangePicker
      value={value}
      onChange={onChange}
      i18nNamespace="exhibitions.visitDate"
      analyticsPrefix="visit_date"
      selectionMode="calendar"
    />
  );
}
