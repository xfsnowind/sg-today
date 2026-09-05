"use client";

import { useTranslations } from "next-intl";
import { CONCERT_FILTER_KEYS, type ConcertFilterKey } from "@/lib/concert-filters";

export type ConcertFilterCounts = Record<ConcertFilterKey, number>;

/**
 * The /concerts chip strip (#60).
 *
 * Single-select, like the exhibitions strip. Time is NOT here — it is an
 * orthogonal second axis carried by `DateRangePicker`, because `this-week` is
 * a subset of `this-month` and a single-select enum cannot express "this month
 * but not this week". See `lib/concert-filters.ts` for why `free` is absent.
 */
export function ConcertFilters({
  active,
  totalCount,
  counts,
  onChange,
}: {
  active: ConcertFilterKey | null;
  totalCount: number;
  counts: ConcertFilterCounts;
  onChange: (k: ConcertFilterKey | null) => void;
}) {
  const t = useTranslations("concerts.filters");
  // `|| active === k` keeps the selected chip visible even at count 0, so a
  // user who filtered down to nothing can still click it off.
  const visibleKeys = CONCERT_FILTER_KEYS.filter((k) => counts[k] > 0 || active === k);
  const baseClass = "px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors";
  const inactiveClass =
    "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]";
  const activeClass = "bg-[var(--color-orange)] text-white border-[var(--color-orange)]";

  const filterLabel: Record<ConcertFilterKey, string> = {
    "opening-soon": t("openingSoon"),
    "on-sale-recent": t("onSaleRecent"),
    "has-tickets": t("hasTickets"),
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

/**
 * Mobile-only compact `<select>` pill used below 640px in place of the chip
 * strip — a visual pill with a transparent native `<select>` overlaid, so a tap
 * opens the OS picker. Same pattern as `ExhibitionFiltersMobile` and the home
 * `MobileFilters`. This is a genuinely different component, not a CSS variant,
 * which is why the e2e suite covers it separately.
 */
export function ConcertFiltersMobile({
  active,
  totalCount,
  counts,
  onChange,
}: {
  active: ConcertFilterKey | null;
  totalCount: number;
  counts: ConcertFilterCounts;
  onChange: (k: ConcertFilterKey | null) => void;
}) {
  const t = useTranslations("concerts.filters");
  const visibleKeys = CONCERT_FILTER_KEYS.filter((k) => counts[k] > 0 || active === k);
  const value = active ?? "";

  const filterLabel: Record<ConcertFilterKey, string> = {
    "opening-soon": t("openingSoon"),
    "on-sale-recent": t("onSaleRecent"),
    "has-tickets": t("hasTickets"),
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
          onChange(next === "" ? null : (next as ConcertFilterKey));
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
