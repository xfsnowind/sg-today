"use client";

import { useMemo } from "react";
import type { DateFilter } from "@sg-today/types";

function getDateLabels(): { value: DateFilter; label: string }[] {
  const now = new Date();
  // Get SGT day of week: 0=Sun, 6=Sat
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
}

export function DatePills({ active, onChange }: DatePillsProps) {
  const options = useMemo(() => getDateLabels(), []);
  return (
    <div className="flex flex-row gap-2 flex-wrap">
      {options.map((opt) => {
        const isActive = active === opt.value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${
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
