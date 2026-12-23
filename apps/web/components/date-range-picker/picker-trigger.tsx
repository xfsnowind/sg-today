import type { RefObject } from "react";
import type { useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { formatMonthDay } from "@/lib/format-date";
import { isRangeActive, type DateRange } from "@/lib/date-range";
import { dayToDate } from "@/lib/range-calendar";

/**
 * "chip" is the compact white chip of the filter strips on /exhibitions and
 * /concerts. "pill" is the home page's pill row: dashed while idle, and with a
 * range the same orange gradient as an active preset pill, so the row has
 * exactly one orange pill.
 */
export type TriggerVariant = "chip" | "pill";

const SKIN: Record<TriggerVariant, { base: string; active: string; idle: string }> = {
  chip: {
    base: "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors",
    active: "bg-[var(--color-orange)] text-white border-[var(--color-orange)]",
    idle: "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)] hover:text-[var(--color-orange)]",
  },
  pill: {
    base: "inline-flex items-center gap-1.5 shrink-0 px-3.5 sm:px-4 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-all cursor-pointer",
    active:
      "border border-transparent bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25",
    idle: "border border-dashed border-[var(--color-text-muted)]/50 bg-white text-[var(--color-text-secondary)] hover:border-solid hover:border-[var(--color-orange)] hover:text-[var(--color-orange)]",
  },
};

export function PickerTrigger({
  ref,
  value,
  count,
  variant,
  open,
  onClick,
  t,
  locale,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  value: DateRange;
  count?: number;
  variant: TriggerVariant;
  open: boolean;
  onClick: () => void;
  t: ReturnType<typeof useTranslations<"dateRange">>;
  locale: Locale;
}) {
  const active = isRangeActive(value);
  const skin = SKIN[variant];
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={t("ariaLabel")}
      className={`${skin.base} ${active ? skin.active : skin.idle}`}
    >
      <span aria-hidden>📅</span>
      <span>{triggerLabel(value, t, locale)}</span>
      {active && count != null && count > 0 && (
        <span className="tabular-nums">
          {" · "}
          {count.toLocaleString("en-SG")}
        </span>
      )}
      {active && (
        <span aria-hidden className="opacity-80 text-xs">
          ▾
        </span>
      )}
    </button>
  );
}

function triggerLabel(
  { from, to }: DateRange,
  t: ReturnType<typeof useTranslations<"dateRange">>,
  locale: Locale,
): string {
  const fromLabel = from && formatMonthDay(dayToDate(from), locale);
  const toLabel = to && formatMonthDay(dayToDate(to), locale);
  if (fromLabel && toLabel) {
    return from === to
      ? t("triggerSingleDay", { date: fromLabel })
      : t("triggerRange", { from: fromLabel, to: toLabel });
  }
  if (fromLabel) return t("triggerFrom", { date: fromLabel });
  if (toLabel) return t("triggerUntil", { date: toLabel });
  return t("trigger");
}
