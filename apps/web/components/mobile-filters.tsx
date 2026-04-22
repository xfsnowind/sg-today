"use client";

import { useMemo } from "react";
import { CATEGORIES } from "@sg-today/types";
import type { DateFilter } from "@sg-today/types";
import { getDateLabels } from "./date-pills";

interface MobileFiltersProps {
  date: DateFilter;
  category: string;
  onDateChange: (date: DateFilter) => void;
  onCategoryChange: (category: string) => void;
  mockNow?: Date;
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

export function MobileFilters({
  date,
  category,
  onDateChange,
  onCategoryChange,
  mockNow,
}: MobileFiltersProps) {
  const dateOptions = useMemo(() => getDateLabels(mockNow ?? new Date()), [mockNow]);

  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <select
          value={date}
          onChange={(e) => onDateChange(e.target.value as DateFilter)}
          aria-label="Date filter"
          className="w-full appearance-none px-3 py-2 pr-7 rounded-full text-sm font-medium bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-sm cursor-pointer"
        >
          {dateOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <span className="text-white">{chevron}</span>
      </div>
      <div className="relative flex-1">
        <select
          value={category}
          onChange={(e) => onCategoryChange(e.target.value)}
          aria-label="Category filter"
          className="w-full appearance-none px-3 py-2 pr-7 rounded-full text-sm font-medium bg-[var(--color-text-primary)] text-white shadow-sm cursor-pointer"
        >
          {CATEGORIES.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.icon} {cat.label}
            </option>
          ))}
        </select>
        <span className="text-white">{chevron}</span>
      </div>
    </div>
  );
}
