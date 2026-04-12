"use client";

import Link from "next/link";
import { SearchBar } from "./search-bar";

interface NavProps {
  onSearch?: (query: string) => void;
}

export function Nav({ onSearch }: NavProps) {
  return (
    <nav
      aria-label="Main navigation"
      className="sticky top-0 z-50 bg-white/85 backdrop-blur-lg border-b border-[var(--color-border)]"
    >
      <div className="max-w-[1280px] mx-auto px-6 h-14 flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-0 shrink-0">
          <span className="font-[family-name:var(--font-display)] text-xl font-extrabold bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] bg-clip-text text-transparent">
            SG
          </span>
          <span className="font-[family-name:var(--font-display)] text-xl font-extrabold text-[var(--color-text-secondary)]">
            today
          </span>
        </Link>
        <SearchBar onSearch={onSearch} />
        <Link
          href="/feedback"
          className="shrink-0 text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
        >
          Feedback
        </Link>
      </div>
    </nav>
  );
}
