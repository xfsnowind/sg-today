"use client";

import { useMemo } from "react";
import type { DateFilter } from "@sg-today/types";

export function getDateLabels(now: Date): { value: DateFilter; label: string }[] {
  const sgtDow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" })).getDay();
  const isWeekend = sgtDow === 0 || sgtDow === 6;

  return [
    { value: "today", label: "Today" },
    { value: "tomorrow", label: "Tomorrow" },
    { value: "weekend", label: "This Weekend" },
    ...(isWeekend
      ? [{ value: "next-week" as DateFilter, label: "Next Week" }]
      : [{ value: "week" as DateFilter, label: "This Week" }]),
    { value: "past", label: "Past Events" },
  ];
}

interface DatePillsProps {
  active: DateFilter;
  onChange: (filter: DateFilter) => void;
  mockNow?: Date;
}

export function DatePills({ active, onChange, mockNow }: DatePillsProps) {
  const options = useMemo(() => getDateLabels(mockNow ?? new Date()), [mockNow]);
  return (
    <div className="flex flex-row gap-2 overflow-x-auto sm:flex-wrap scrollbar-hide">
      {options.map((opt) => {
        const isActive = active === opt.value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`shrink-0 px-3.5 sm:px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${
              isActive
                ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
                : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]/80"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
