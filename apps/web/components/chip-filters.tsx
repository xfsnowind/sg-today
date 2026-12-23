"use client";

interface ChipFiltersProps<K extends string> {
  /** Every filter of the page, in the order it offers them. */
  keys: readonly K[];
  /** The name of each filter, and the whole text of the choice that takes the filter off. */
  labels: Record<K | "all", string>;
  counts: Record<K, number>;
  active: K | null;
  onChange: (key: K | null) => void;
}

/** Filters that match nothing are left out, except the one that is on: it can still be taken off. */
function offeredKeys<K extends string>({ keys, counts, active }: ChipFiltersProps<K>): K[] {
  return keys.filter((key) => counts[key] > 0 || active === key);
}

function chipClass(isOn: boolean): string {
  return `px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
    isOn
      ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
      : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]"
  }`;
}

/** The filters of a list page as chips, one on at a time. A tap on the chip that is on takes it off. */
export function ChipFilters<K extends string>(props: ChipFiltersProps<K>) {
  const { labels, counts, active, onChange } = props;
  return (
    <>
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-pressed={active === null}
        className={chipClass(active === null)}
      >
        {labels.all}
      </button>
      {offeredKeys(props).map((key) => {
        const isOn = active === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(isOn ? null : key)}
            aria-pressed={isOn}
            className={chipClass(isOn)}
          >
            {labels[key]} · {counts[key]}
          </button>
        );
      })}
    </>
  );
}

/**
 * The same filters below 640px: a pill that shows the current choice, with a
 * transparent native `<select>` over it, so a tap opens the phone's own picker.
 * The home page's `MobileFilters` works the same way.
 */
export function ChipFiltersMobile<K extends string>({
  ariaLabel,
  ...props
}: ChipFiltersProps<K> & { ariaLabel: string }) {
  const { labels, counts, active, onChange } = props;
  const tone =
    active === null
      ? "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)]"
      : "bg-[var(--color-orange)] text-white border-[var(--color-orange)]";
  return (
    <div
      className={`relative inline-flex items-center pl-3.5 pr-7 py-1.5 rounded-full text-sm font-semibold border shadow-sm cursor-pointer ${tone}`}
    >
      <span className="whitespace-nowrap pointer-events-none">
        {active === null ? labels.all : `${labels[active]} · ${counts[active]}`}
      </span>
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
        value={active ?? ""}
        onChange={(e) => onChange(props.keys.find((key) => key === e.target.value) ?? null)}
        aria-label={ariaLabel}
        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
      >
        <option value="">{labels.all}</option>
        {offeredKeys(props).map((key) => (
          <option key={key} value={key}>
            {labels[key]} · {counts[key]}
          </option>
        ))}
      </select>
    </div>
  );
}
