"use client";

import { useRef, useCallback, useState } from "react";

interface SearchBarProps {
  onSearch?: (query: string) => void;
}

export function SearchBar({ onSearch }: SearchBarProps) {
  const [value, setValue] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      setValue(next);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        onSearch?.(next.trim());
      }, 300);
    },
    [onSearch],
  );

  return (
    <div className="hidden sm:flex items-center gap-2 bg-[var(--color-surface)] rounded-full px-4 py-2 flex-1 max-w-xs focus-within:ring-2 focus-within:ring-[var(--color-orange)] transition-shadow">
      <svg
        className="w-4 h-4 text-[var(--color-text-muted)] shrink-0"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
        />
      </svg>
      <input
        type="search"
        aria-label="Search events"
        value={value}
        onChange={handleChange}
        placeholder="Search events..."
        className="bg-transparent outline-none text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] w-full"
      />
    </div>
  );
}
