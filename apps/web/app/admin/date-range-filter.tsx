"use client";

import { isValidIsoDay } from "@sg-today/types";

export interface AdminDateRange {
  /** YYYY-MM-DD, or null for "unbounded on this side". */
  from: string | null;
  to: string | null;
}

/** No range at all — the default, meaning ALL data. */
export const ALL_DATES: AdminDateRange = { from: null, to: null };

export function hasRange(r: AdminDateRange): boolean {
  return r.from !== null || r.to !== null;
}

/** from > to describes a window nothing can fall in. */
export function isInvertedRange(r: AdminDateRange): boolean {
  return r.from !== null && r.to !== null && r.from > r.to;
}

/**
 * Admin-local date-range filter: two native day inputs plus a Clear.
 *
 * Deliberately NOT `components/date-range-picker.tsx`, which is the public
 * surface's calendar popover. Three reasons it cannot be reused here:
 *
 *   1. It calls `useTranslations()`. The next-intl provider is mounted only under
 *      `app/[locale]/layout.tsx`, and middleware 308-redirects `/zh/admin*` to
 *      `/admin*` because admin is intentionally un-localized — the hook throws.
 *   2. Its lower bound is hardcoded to today or today−30d (`minDateIso`). This
 *      page filters scraper history reaching back to April, so that component
 *      structurally cannot express the window needed.
 *   3. It emits `trackEvent()` on open/apply/clear. Admin actions are not product
 *      analytics.
 *
 * Native `<input type="date">` rather than a hand-rolled calendar: the browser
 * already supplies a keyboard-accessible, locale-aware day picker, and this
 * surface has none of the public page's requirements (no preset chips, no nights
 * preview, no mobile bottom sheet, no draft/Apply cycle).
 *
 * Committing on change rather than behind an Apply button is the right trade here
 * — unlike the public picker, a half-open window is a legitimate query ("all runs
 * since the 12th"), so there is no incomplete intermediate state to protect the
 * user from.
 */
export function AdminDateRangeFilter({
  value,
  onChange,
  className = "",
}: {
  value: AdminDateRange;
  onChange: (next: AdminDateRange) => void;
  className?: string;
}) {
  const inverted = isInvertedRange(value);

  const field =
    "text-sm px-2 py-1.5 rounded-lg border border-[var(--color-border)] bg-white text-[var(--color-text-primary)]";

  // Sanitise on the way out: a native date input can hold a partially-typed value
  // ("2026-08-0"), and forwarding that would send junk the route only has to
  // discard. An empty input means "unbounded", which is a real state, not junk.
  const commit = (patch: Partial<AdminDateRange>) => {
    const merged = { ...value, ...patch };
    onChange({
      from: isValidIsoDay(merged.from) ? merged.from : null,
      to: isValidIsoDay(merged.to) ? merged.to : null,
    });
  };

  return (
    <div className={`flex items-center gap-2 flex-wrap ${className}`}>
      <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
        From
        <input
          type="date"
          aria-label="From"
          value={value.from ?? ""}
          onChange={(e) => commit({ from: e.target.value || null })}
          className={field}
        />
      </label>
      <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
        To
        <input
          type="date"
          aria-label="To"
          value={value.to ?? ""}
          onChange={(e) => commit({ to: e.target.value || null })}
          className={field}
        />
      </label>
      {/* Conditional render, not CSS `hidden`: a Clear with nothing to clear is a
          dead control that assistive tech and tests can still reach. */}
      {hasRange(value) && (
        <button
          type="button"
          aria-label="Clear date range"
          onClick={() => onChange(ALL_DATES)}
          className="text-xs px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-white cursor-pointer hover:bg-[var(--color-surface)]"
        >
          Clear dates
        </button>
      )}
      {inverted && (
        <span role="status" className="text-xs text-red-600">
          From is after To — showing the previous range
        </span>
      )}
    </div>
  );
}
