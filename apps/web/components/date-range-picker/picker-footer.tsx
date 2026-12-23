import type { useTranslations } from "next-intl";

/**
 * Apply is the wide main action at the bottom, Clear and Cancel are text above
 * it (#129). The footer does not shrink and sits outside the scrolling part, so
 * Apply is in reach also when the sheet is taller than 85vh.
 */
export function PickerFooter({
  canClear,
  canApply,
  onClear,
  onCancel,
  onApply,
  t,
}: {
  canClear: boolean;
  canApply: boolean;
  onClear: () => void;
  onCancel: () => void;
  onApply: () => void;
  t: ReturnType<typeof useTranslations<"dateRange">>;
}) {
  return (
    <div className="flex-shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
      <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-2">
        <button
          type="button"
          className="text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          onClick={onClear}
          disabled={!canClear}
        >
          {t("clear")}
        </button>
        <button
          type="button"
          className="text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] px-2 py-1 transition-colors"
          onClick={onCancel}
        >
          {t("cancel")}
        </button>
      </div>
      <div className="px-4 pb-3">
        <button
          type="button"
          className="w-full text-sm font-semibold px-4 py-2.5 rounded-full bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-lg shadow-[var(--color-orange)]/30 hover:shadow-xl hover:shadow-[var(--color-orange)]/35 hover:brightness-105 active:scale-[0.98] disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed transition-all"
          onClick={onApply}
          disabled={!canApply}
        >
          {t("apply")}
        </button>
      </div>
    </div>
  );
}
