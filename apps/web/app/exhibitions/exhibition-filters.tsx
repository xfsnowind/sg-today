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
  counts,
  onToggle,
  onClear,
}: {
  active: Set<FilterKey>;
  counts: FilterCounts;
  onToggle: (k: FilterKey) => void;
  onClear: () => void;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-center gap-2">
      {KEYS.map((k) => {
        const isOn = active.has(k);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onToggle(k)}
            aria-pressed={isOn}
            className={`px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
              isOn
                ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
                : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]"
            }`}
          >
            {LABEL[k]} · {counts[k]}
          </button>
        );
      })}
      {active.size > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="ml-1 text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-orange)] underline"
        >
          Clear
        </button>
      )}
    </div>
  );
}
