"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { sgtDayOf, type IsoDay } from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import { SM_MIN_PX } from "@/lib/breakpoints";
import { isRangeActive, type DateRange } from "@/lib/date-range";
import { useAnchoredPosition } from "@/lib/hooks/use-anchored-position";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { useLatest } from "@/lib/hooks/use-latest";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import {
  draftPreview,
  draftStatus,
  monthOf,
  nextDraft,
  rangeBounds,
  rangePresets,
} from "@/lib/range-calendar";
import { useRenderClock } from "@/lib/render-clock";
import { PickerFooter } from "./picker-footer";
import { PickerTrigger, type TriggerVariant } from "./picker-trigger";
import { PresetChips } from "./preset-chips";
import { RangeCalendar } from "./range-calendar";
import { RangePreview } from "./range-preview";

export { parseRangeParams, type DateRange } from "@/lib/date-range";

/** The dialog's `w-[320px]`. */
const DIALOG_WIDTH = 320;

/**
 * The date range picker of the home page, /exhibitions and /concerts (issue
 * #45): a trigger, and a dialog that works on a draft.
 *
 * - A tap on a day or a preset changes only the draft.
 * - Apply commits it, and so does Enter (#131). Cancel, Escape and a press
 *   outside drop it. Clear commits the empty range at once.
 * - The dialog hangs from the trigger from 640px up and is a bottom sheet
 *   below. It is a child of `document.body`: the pickers sit in sticky strips
 *   with a `backdrop-filter`, and a fixed element inside one is placed against
 *   the strip, not the window.
 */
export function DateRangePicker({
  value,
  onChange,
  i18nNamespace,
  analyticsPrefix,
  count,
  disablePast = false,
  maxAheadDays,
  triggerVariant = "chip",
  showPresets = true,
}: {
  value: DateRange;
  onChange: (r: DateRange) => void;
  /** Where the copy is. Each namespace has the keys of `dateRange`. */
  i18nNamespace: string;
  /** Events are `{prefix}_open`, `_apply`, `_clear` and `_cancel`. */
  analyticsPrefix: string;
  /** Results in the range, shown on an active trigger (audit #121). */
  count?: number;
  /** Today (SGT) is the first day to pick, instead of 30 days ago. */
  disablePast?: boolean;
  /** Today + N days is the last day to pick. */
  maxAheadDays?: number;
  triggerVariant?: TriggerVariant;
  /** Off on a page whose own filters are the quick way to a preset. */
  showPresets?: boolean;
}) {
  const t = useTranslations(i18nNamespace as "dateRange");
  const locale = useLocale() as Locale;
  const { now, read: readClock } = useRenderClock();

  const [open, setOpen] = useState(false);
  const [today, setToday] = useState(() => sgtDayOf(now));
  const [draft, setDraft] = useState(value);
  // The `value` the draft started from.
  const [draftedFrom, setDraftedFrom] = useState(value);
  const [viewMonth, setViewMonth] = useState(() => monthOf(value.from ?? today));
  const [hovered, setHovered] = useState<IsoDay | null>(null);

  const startDraft = (openedOn: IsoDay) => {
    setDraft(value);
    setDraftedFrom(value);
    setViewMonth(monthOf(value.from ?? openedOn));
    setHovered(null);
  };
  // The page can take another range under an open picker: a click that React
  // replays while it hydrates comes before the page has read its URL.
  if (open && draftedFrom !== value) startDraft(today);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const isDesktop = useMediaQuery(`(min-width: ${SM_MIN_PX}px)`);
  const anchor = useAnchoredPosition(triggerRef, open && isDesktop, DIALOG_WIDTH);

  const bounds = rangeBounds(today, { disablePast, maxAheadDays });
  const presets = rangePresets(today);
  const activePreset = presets.find(
    ({ range }) => range.from === draft.from && range.to === draft.to,
  )?.key;
  const status = draftStatus(draft, bounds);
  const preview = draftPreview(draft);
  const isDirty = draft.from !== value.from || draft.to !== value.to;
  const canApply = isDirty && status === "ok";

  const report = (action: string, params: Record<string, string | number> = {}) =>
    trackEvent(`${analyticsPrefix}_${action}`, params);
  const close = () => setOpen(false);

  const toggle = () => {
    if (open) return close();
    report("open");
    // The day of the click, not of the mount: a tab left open past SGT midnight
    // kept yesterday as the first day to pick (review F11).
    const openedOn = sgtDayOf(readClock());
    setToday(openedOn);
    startDraft(openedOn);
    setOpen(true);
  };
  const apply = () => {
    report("apply", {
      from: draft.from ?? "",
      to: draft.to ?? "",
      nights: preview.kind === "span" ? preview.nights : 0,
      preset: activePreset ?? "custom",
    });
    onChange(draft);
    close();
  };
  const clear = () => {
    report("clear");
    onChange({ from: null, to: null });
    close();
  };
  const cancel = () => {
    report("cancel");
    close();
  };

  useFocusTrap(dialogRef, open, close);

  // Enter applies the draft (#131). It is heard on the document, not on the
  // dialog, because a month button that disables itself drops focus to the
  // body. A focused button keeps its own Enter, and so does the search box,
  // where "/" moves focus (#557). A day does not: Space is its tap.
  const onEnter = useLatest((e: KeyboardEvent) => {
    const control = (e.target as Element).closest?.("button, input");
    if (control && !control.hasAttribute("data-day-cell")) return;
    if (!canApply) return;
    e.preventDefault();
    apply();
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter") onEnter.current(e);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || dialogRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, onEnter]);

  // Focus goes into the dialog when it opens, so a screen reader enters it, and
  // back to the trigger when it closes (FE-1).
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const id = setTimeout(() => dialogRef.current?.focus(), 0);
    return () => {
      clearTimeout(id);
      trigger?.focus();
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-block">
      <PickerTrigger
        ref={triggerRef}
        value={value}
        count={count}
        variant={triggerVariant}
        open={open}
        onClick={toggle}
        t={t}
        locale={locale}
      />

      {open &&
        createPortal(
          <>
            <div
              aria-hidden
              onClick={close}
              className="fixed inset-0 z-[60] bg-black/40 sm:hidden motion-safe:animate-[picker-fade_200ms_ease-out_both]"
            />
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              aria-label={t("ariaDialog")}
              style={anchor ?? undefined}
              className={`bg-white border border-[var(--color-border)] shadow-2xl fixed z-[70] flex flex-col ${
                isDesktop
                  ? "w-[320px] max-h-none rounded-2xl overflow-hidden origin-top-left motion-safe:animate-[picker-pop_220ms_cubic-bezier(0.16,1,0.3,1)_both]"
                  : "inset-x-0 bottom-0 rounded-t-2xl border-x-0 border-b-0 max-h-[85vh] overflow-hidden motion-safe:animate-[picker-rise_260ms_cubic-bezier(0.16,1,0.3,1)_both]"
              }`}
              data-date-range-popover=""
            >
              <div className="flex-1 overflow-y-auto overflow-x-hidden">
                {/* The sheet's drag handle. */}
                <div aria-hidden className="sm:hidden flex justify-center pt-2.5 pb-1">
                  <span className="block h-1 w-10 rounded-full bg-[var(--color-border)]" />
                </div>
                <div className="px-4 pt-3 pb-3.5 border-b border-[var(--color-border)] bg-gradient-to-br from-[var(--color-surface-warm)] to-white sm:pt-4 flex items-center gap-3">
                  <span
                    aria-hidden
                    className="grid h-10 w-10 shrink-0 place-items-center -rotate-6 rounded-2xl bg-gradient-to-br from-[var(--color-orange)]/15 to-[var(--color-orange-light)]/30 text-xl shadow-sm"
                  >
                    📅
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-[family-name:var(--font-display)] font-extrabold text-base leading-tight tracking-tight text-[var(--color-text-primary)]">
                      {t("heading")}
                    </h3>
                    <p className="text-xs text-[var(--color-text-muted)] mt-0.5">{t("subtitle")}</p>
                  </div>
                </div>

                {showPresets && (
                  <PresetChips
                    presets={presets}
                    active={activePreset}
                    onPick={({ range }) => {
                      setDraft(range);
                      // At month end "This weekend" can be in the next month.
                      if (range.from) setViewMonth(monthOf(range.from));
                    }}
                    t={t}
                  />
                )}
                <RangeCalendar
                  viewMonth={viewMonth}
                  onViewMonth={setViewMonth}
                  draft={draft}
                  hovered={hovered}
                  onHover={setHovered}
                  onDay={(day) => setDraft((d) => nextDraft(d, day))}
                  bounds={bounds}
                  today={today}
                  t={t}
                  locale={locale}
                />
                <RangePreview
                  status={status}
                  preview={preview}
                  bounds={bounds}
                  t={t}
                  locale={locale}
                />
              </div>
              <PickerFooter
                canClear={isRangeActive(value) || isRangeActive(draft)}
                canApply={canApply}
                onClear={clear}
                onCancel={cancel}
                onApply={apply}
                t={t}
              />
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
