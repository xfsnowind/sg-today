"use client";

import { CATEGORIES } from "@sg-today/types";

interface CategoryTabsProps {
  active: string;
  onChange: (categoryId: string) => void;
}

export function CategoryTabs({ active, onChange }: CategoryTabsProps) {
  return (
    <div className="relative">
      <div
        className="flex flex-row gap-2 overflow-x-auto scrollbar-none pb-1"
        role="tablist"
        aria-label="Event categories"
      >
        {CATEGORIES.map((cat) => {
          const isActive = active === cat.id;
          return (
            <button
              key={cat.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(cat.id)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                isActive
                  ? "bg-[var(--color-text-primary)] text-white"
                  : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-gray-200"
              }`}
            >
              <span className="text-base">{cat.icon}</span>
              <span>{cat.label}</span>
            </button>
          );
        })}
      </div>
      <div className="absolute right-0 top-0 bottom-0 w-12 bg-gradient-to-l from-white to-transparent pointer-events-none" />
    </div>
  );
}
