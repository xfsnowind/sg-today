"use client";

import type { DateFilter } from "@sg-today/types";

const DATE_OPTIONS: { value: DateFilter; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "weekend", label: "This Weekend" },
  { value: "week", label: "This Week" },
  { value: "past", label: "Past Events" },
];

interface DatePillsProps {
  active: DateFilter;
  onChange: (filter: DateFilter) => void;
}

export function DatePills({ active, onChange }: DatePillsProps) {
  return (
    <div className="flex flex-row gap-2 flex-wrap">
      {DATE_OPTIONS.map((opt) => {
        const isActive = active === opt.value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all cursor-pointer ${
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
