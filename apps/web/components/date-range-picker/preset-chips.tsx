import type { useTranslations } from "next-intl";
import type { Preset } from "@/lib/range-calendar";

export function PresetChips({
  presets,
  active,
  onPick,
  t,
}: {
  presets: Preset[];
  /** Key of the preset that the draft equals. */
  active: string | undefined;
  onPick: (preset: Preset) => void;
  t: ReturnType<typeof useTranslations<"dateRange">>;
}) {
  return (
    <div className="px-4 pt-3">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <button
            key={preset.key}
            type="button"
            onClick={() => onPick(preset)}
            className={`text-xs font-semibold px-3 py-1.5 rounded-full transition-all ${
              preset.key === active
                ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
                : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-orange)]/10 hover:text-[var(--color-orange)]"
            }`}
          >
            {t(preset.labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
}
