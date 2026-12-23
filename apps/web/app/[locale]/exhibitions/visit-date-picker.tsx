"use client";

import { DateRangePicker } from "@/components/date-range-picker";
import type { DateRange } from "@/lib/date-range";

export type VisitRange = DateRange;

/**
 * Exhibitions visit-date picker — thin wrapper around the shared
 * <DateRangePicker> (extracted for issue #45 so the home page reuses the
 * same draft-pattern popover). Keeps the original `exhibitions.visitDate`
 * copy and the `visit_date_*` analytics event names unchanged.
 *
 * Same tap-tap range calendar AND the same bounds as the home picker —
 * visit dates clamp to [today, today+30d] (past days disabled, one-month
 * horizon). Planning a visit is inherently forward-looking; the Recently
 * ended archive still surfaces past closures on its own (it only hides
 * while a from-today range is active), and stale ?from=/?to= URLs keep
 * filtering — the bounds gate the picker UI, not the URL. Per-surface
 * differences kept:
 * - presets stay (this page has no date-pill row — they're the only fast
 *   path) and reflect straight onto the calendar;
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
      disablePast
      maxAheadDays={30}
    />
  );
}
