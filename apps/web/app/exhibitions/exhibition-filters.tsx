"use client";

export type FilterKey = "open" | "free" | "family" | "indoor" | "outdoor";

export interface FilterCounts {
  open: number;
  free: number;
  family: number;
  indoor: number;
  outdoor: number;
}

const LABEL: Record<FilterKey, string> = {
  open: "Open now",
  free: "Free",
  family: "Family",
  indoor: "Indoor",
  outdoor: "Outdoor",
};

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
  const visibleKeys = KEYS.filter((k) => counts[k] > 0 || active === k);
  const baseClass = "px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors";
  const inactiveClass =
    "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]";
  const activeClass = "bg-[var(--color-orange)] text-white border-[var(--color-orange)]";

  return (
    <>
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-pressed={active === null}
        className={`${baseClass} ${active === null ? activeClass : inactiveClass}`}
      >
        All · {totalCount}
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
            {LABEL[k]} · {counts[k]}
          </button>
        );
      })}
    </>
  );
}
