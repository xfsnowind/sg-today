"use client";

import { useTranslations } from "next-intl";

export type FilterKey = "open" | "free" | "family" | "indoor" | "outdoor";

export interface FilterCounts {
  open: number;
  free: number;
  family: number;
  indoor: number;
  outdoor: number;
}

const KEYS: FilterKey[] = ["open", "free", "family", "indoor", "outdoor"];

export function ExhibitionFilters({
  active,
  totalCount,
  counts,
  onChange,
}: {
  active: FilterKey | null;
  totalCount: number;
  counts: FilterCounts;
  onChange: (k: FilterKey | null) => void;
}) {
  const t = useTranslations("exhibitions.filters");
  const visibleKeys = KEYS.filter((k) => counts[k] > 0 || active === k);
  const baseClass = "px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors";
  const inactiveClass =
    "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]";
  const activeClass = "bg-[var(--color-orange)] text-white border-[var(--color-orange)]";

  const filterLabel: Record<FilterKey, string> = {
    open: t("openNow"),
    free: t("free"),
    family: t("family"),
    indoor: t("indoor"),
    outdoor: t("outdoor"),
  };

  return (
    <>
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-pressed={active === null}
        className={`${baseClass} ${active === null ? activeClass : inactiveClass}`}
      >
        {t("all", { count: totalCount })}
      </button>
      {visibleKeys.map((k) => {
        const isOn = active === k;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onChange(isOn ? null : k)}
            aria-pressed={isOn}
            className={`${baseClass} ${isOn ? activeClass : inactiveClass}`}
          >
            {filterLabel[k]} · {counts[k]}
          </button>
        );
      })}
    </>
  );
}

// Mobile-only compact <select> pill used on <640px in place of the wrapping
// chip strip. Mirrors the home `MobileFilters` SelectPill pattern: render the
// current label sized to itself, with a transparent native <select> overlay so
// taps open the OS picker. Zero-count options are still hidden (matches chip
// strip behaviour). The "All · N" entry maps to value "" (active === null).
const SELECT_KEYS: FilterKey[] = KEYS;

export function ExhibitionFiltersMobile({
  active,
  totalCount,
  counts,
  onChange,
}: {
  active: FilterKey | null;
  totalCount: number;
  counts: FilterCounts;
  onChange: (k: FilterKey | null) => void;
}) {
  const t = useTranslations("exhibitions.filters");
  const visibleKeys = SELECT_KEYS.filter((k) => counts[k] > 0 || active === k);
  const value = active ?? "";

  const filterLabel: Record<FilterKey, string> = {
    open: t("openNow"),
    free: t("free"),
    family: t("family"),
    indoor: t("indoor"),
    outdoor: t("outdoor"),
  };

  const currentLabel =
    active === null
      ? t("all", { count: totalCount })
      : `${filterLabel[active]} · ${counts[active]}`;
  const isActive = active !== null;
  const bg = isActive
    ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
    : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)]";
  return (
    <div
      className={`relative inline-flex items-center pl-3.5 pr-7 py-1.5 rounded-full text-sm font-semibold border shadow-sm cursor-pointer ${bg}`}
    >
      <span className="whitespace-nowrap pointer-events-none">{currentLabel}</span>
      <svg
        className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none h-3.5 w-3.5"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden
      >
        <path
          fillRule="evenodd"
          d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
          clipRule="evenodd"
        />
      </svg>
      <select
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next === "" ? null : (next as FilterKey));
        }}
        aria-label={t("ariaLabel")}
        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
      >
        <option value="">{t("all", { count: totalCount })}</option>
        {visibleKeys.map((k) => (
          <option key={k} value={k}>
            {filterLabel[k]} · {counts[k]}
          </option>
        ))}
      </select>
    </div>
  );
}
