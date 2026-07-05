"use client";

import { DateRangePicker, type DateRange } from "@/components/date-range-picker";

export type VisitRange = DateRange;

/**
 * Exhibitions visit-date picker — thin wrapper around the shared
 * <DateRangePicker> (extracted for issue #45 so the home page reuses the
 * same draft-pattern popover). Keeps the original `exhibitions.visitDate`
 * copy and the `visit_date_*` analytics event names unchanged.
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
    />
  );
}
