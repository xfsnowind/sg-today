"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { CATEGORIES } from "@sg-today/types";
import type { DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getDateLabels } from "./date-pills";
import { DateRangePicker, type DateRange } from "./date-range-picker";
import { useNow } from "@/lib/render-clock";

// Issue #45: a native <select> can't render "no selection", so while a
// custom range is applied the date pill shows this sentinel option instead.
const CUSTOM_RANGE = "custom-range";
type DateOption = DateFilter | typeof CUSTOM_RANGE;

interface MobileFiltersProps {
  date: DateFilter;
  category: string;
  onDateChange: (date: DateFilter) => void;
  onCategoryChange: (category: string) => void;
  mockNow?: Date;
  /** Live count of events for the current filter combination (>0 → suffixed onto the date pill's visible label). */
  count?: number;
  /** Custom from/to range (issue #45). Only rendered when onRangeChange is provided. */
  range?: DateRange;
  onRangeChange?: (r: DateRange) => void;
}

const chevron = (
  <svg
    className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none h-3.5 w-3.5"
    viewBox="0 0 20 20"
    fill="currentColor"
  >
    <path
      fillRule="evenodd"
      d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
      clipRule="evenodd"
    />
  </svg>
);

// A native <select> sizes itself to the widest <option>, which would let one
// long category label like "🎵 Music & Nightlife" bloat the pill. Instead we
// render a button showing the current selection (sized to its own text), with
// a transparent <select> overlay that still gives users the native picker UI.
function SelectPill<T extends string>({
  value,
  options,
  onChange,
  label,
  variant,
  isActive,
  filterType,
  count,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  variant: "orange" | "dark";
  // Audit #120: when the filter is non-default, render a visible dot so
  // mobile users can spot at-a-glance that a filter is applied.
  isActive: boolean;
  // Audit #140: register a `mobile_filter_open` event onFocus so we can
  // measure how often each filter's native picker is opened — pairs with
  // `filter_change` for funnel math.
  filterType: string;
  /** Live event count appended to the visible label only — the dropdown
   *  options stay unchanged so the picker doesn't show one option with a
   *  count and the rest without. */
  count?: number;
}) {
  const current = options.find((o) => o.value === value)?.label ?? "";
  const showCount = count != null && count > 0;
  const fmtCount = showCount ? count.toLocaleString("en-SG") : "";
  const bg =
    variant === "orange"
      ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)]"
      : "bg-[var(--color-text-primary)]";

  // The visible label sizes the pill (fit-content); the <select> sits on top
  // as a transparent overlay so tapping anywhere opens the native picker.
  return (
    <div
      className={`relative inline-flex items-center pl-3.5 pr-7 py-1.5 rounded-full text-sm font-medium text-white shadow-sm cursor-pointer ${bg}`}
    >
      {isActive && (
        <span
          aria-hidden="true"
          className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.25)]"
        />
      )}
      <span className="whitespace-nowrap pointer-events-none">
        {current}
        {showCount && (
          <>
            {" · "}
            <span className="tabular-nums">{fmtCount}</span>
          </>
        )}
      </span>
      <span className="text-white">{chevron}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        onFocus={() => trackEvent("mobile_filter_open", { filter_type: filterType })}
        aria-label={label}
        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MobileFilters({
  date,
  category,
  onDateChange,
  onCategoryChange,
  mockNow,
  count,
  range,
  onRangeChange,
}: MobileFiltersProps) {
  const t = useTranslations("filters");
  const rangeActive = !!(range?.from || range?.to);
  // Render clock — same reason as DatePills (lib/render-clock.tsx).
  const clock = useNow();
  const dateOptions = useMemo<{ value: DateOption; label: string }[]>(
    () => [
      ...getDateLabels(mockNow ?? clock, t),
      // Sentinel shown (and selected) only while a range is applied; picking
      // any real preset routes through onDateChange, whose caller clears the
      // range (mutual exclusion, issue #45).
      ...(rangeActive ? [{ value: CUSTOM_RANGE as DateOption, label: t("customRange") }] : []),
    ],
    [mockNow, clock, t, rangeActive],
  );
  const categoryOptions = useMemo(
    () => CATEGORIES.map((c) => ({ value: c.id, label: `${c.icon} ${t(c.id)}` })),
    [t],
  );

  return (
    <div className="flex gap-2 overflow-x-auto scrollbar-hide">
      <SelectPill<DateOption>
        value={rangeActive ? CUSTOM_RANGE : date}
        options={dateOptions}
        onChange={(v) => {
          if (v !== CUSTOM_RANGE) onDateChange(v);
        }}
        label={t("dateFilterAriaLabel")}
        variant="orange"
        // Default date is "today" — anything else (incl. a custom range) is
        // a deliberate selection.
        isActive={date !== "today" || rangeActive}
        filterType="date"
        count={count}
      />
      <SelectPill
        value={category}
        options={categoryOptions}
        onChange={onCategoryChange}
        label={t("categoryFilterAriaLabel")}
        variant="dark"
        isActive={category !== "all"}
        filterType="category"
      />
      {range && onRangeChange && (
        <DateRangePicker
          value={range}
          onChange={onRangeChange}
          i18nNamespace="dateRange"
          analyticsPrefix="date_range"
          mockNow={mockNow}
          disablePast
          maxAheadDays={30}
          triggerVariant="pill"
          showPresets={false}
        />
      )}
    </div>
  );
}
