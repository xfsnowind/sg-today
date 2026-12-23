"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations, useLocale } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { sgtDayOf, type IsoDay } from "@sg-today/types";
import { formatMonthDay, localeToBCP47 } from "@/lib/format-date";
import { SM_MIN_PX } from "@/lib/breakpoints";
import { isRangeActive, type DateRange } from "@/lib/date-range";
import { useAnchoredPosition } from "@/lib/hooks/use-anchored-position";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { useLatest } from "@/lib/hooks/use-latest";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import {
  addMonths,
  buildMonthGrid,
  dayCell,
  dayToDate,
  draftPreview,
  draftStatus,
  firstOfMonth,
  monthOf,
  nextDraft,
  rangeBounds,
  rangePresets,
} from "@/lib/range-calendar";
import type { Locale } from "@/i18n/routing";
import { useRenderClock } from "@/lib/render-clock";

export { parseRangeParams, type DateRange } from "@/lib/date-range";

/** The dialog's `w-[320px]`. */
const DIALOG_WIDTH = 320;

/**
 * Shared arbitrary date-range picker (issue #45) — the "draft pattern"
 * popover extracted from the /exhibitions visit-date picker so the home
 * page can reuse it verbatim:
 * - calendar taps / preset chips only mutate a local draft;
 * - Apply commits (dirty + valid; Enter fast-commits the same way, #131),
 *   Cancel / Escape / outside-click discard;
 * - Clear is the one immediate-commit shortcut ({null, null}).
 *
 * Portalled to document.body because both call sites live inside sticky
 * strips with `backdrop-filter`, which creates a containing block for
 * `position: fixed` children. Desktop anchors via getBoundingClientRect;
 * mobile (<640px) renders as a fixed bottom sheet.
 *
 * Per-surface knobs: `i18nNamespace` (copy), `analyticsPrefix`
 * (`{prefix}_open/apply/clear/cancel` event names), `count` (live result
 * count suffixed onto the active trigger, audit #121 pattern), `disablePast` +
 * `maxAheadDays` (issue #45 bounds — both surfaces clamp to
 * [today, today+30d]; omitting them keeps the legacy −30d floor).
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
  i18nNamespace: string;
  analyticsPrefix: string;
  count?: number;
  /** Floor both inputs at today (SGT) instead of the legacy today−30d. */
  disablePast?: boolean;
  /** Cap both inputs at today + N days; out-of-bounds drafts disable Apply. */
  maxAheadDays?: number;
  /**
   * Trigger skin. "chip" = compact white-bordered chip (exhibitions filter
   * strip). "pill" = home date-pill family: dashed "custom" pill when idle,
   * the same orange gradient as an active preset pill when a range is
   * applied — so the active thing in the row is always exactly one orange
   * pill.
   */
  triggerVariant?: "chip" | "pill";
  /**
   * Quick-preset chips inside the popover. On when the picker is the
   * surface's only date control (exhibitions); off on the home page, where
   * the pill row next to the trigger already IS the preset fast path.
   */
  showPresets?: boolean;
}) {
  // next-intl types namespaces against the message catalog; this shared
  // component takes the namespace as a plain string, so cast once here.
  const t = useTranslations(i18nNamespace as Parameters<typeof useTranslations>[0]) as (
    key: string,
    params?: Record<string, string | number>,
  ) => string;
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

  const fmtDisplay = (day: IsoDay) => formatMonthDay(dayToDate(day), locale);

  // Calendar derivations.
  // All three formatters pin timeZone to UTC: the day cells are UTC-midnight
  // instants, so the browser's local zone would shift every label one day
  // west of SGT (June header over a July grid, aria-labels a day early) for
  // overseas visitors. Review F2.
  const localeTag = localeToBCP47(locale);
  const fmtFullDate = (day: IsoDay) =>
    new Intl.DateTimeFormat(localeTag, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(dayToDate(day));
  const monthLabel = new Intl.DateTimeFormat(localeTag, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(firstOfMonth(viewMonth));
  const weekdayInitials = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(localeTag, { weekday: "narrow", timeZone: "UTC" });
    // 2026-04-06 is a Monday — the grid is Monday-start like the site's
    // Mon→Sun "This Week" filter.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2026, 3, 6 + i))));
  }, [localeTag]);
  const prevMonthDisabled = viewMonth <= monthOf(bounds.min);
  const nextMonthDisabled = !!bounds.max && viewMonth >= monthOf(bounds.max);

  const isActive = isRangeActive(value);
  const triggerLabel =
    value.from && value.to
      ? value.from === value.to
        ? t("triggerSingleDay", { date: fmtDisplay(value.from) })
        : t("triggerRange", { from: fmtDisplay(value.from), to: fmtDisplay(value.to) })
      : value.from
        ? t("triggerFrom", { date: fmtDisplay(value.from) })
        : value.to
          ? t("triggerUntil", { date: fmtDisplay(value.to) })
          : t("trigger");

  const showCount = isActive && count != null && count > 0;
  const fmtCount = showCount ? count.toLocaleString("en-SG") : "";

  const activePreset = presets.find(
    ({ range }) => range.from === draft.from && range.to === draft.to,
  )?.key;
  const status = draftStatus(draft, bounds);
  const preview = draftPreview(draft);
  const isDirty = draft.from !== value.from || draft.to !== value.to;
  const canApply = isDirty && status === "ok";

  const close = () => setOpen(false);
  const toggle = () => {
    if (open) return close();
    trackEvent(`${analyticsPrefix}_open`, {});
    // The time of the click, not of the mount: a tab left open past SGT
    // midnight kept yesterday as the first day to pick (review F11).
    const openedOn = sgtDayOf(readClock());
    setToday(openedOn);
    startDraft(openedOn);
    setOpen(true);
  };
  const apply = () => {
    trackEvent(`${analyticsPrefix}_apply`, {
      from: draft.from ?? "",
      to: draft.to ?? "",
      nights: preview.kind === "span" ? preview.nights : 0,
      preset: activePreset ?? "custom",
    });
    onChange(draft);
    close();
  };
  const clear = () => {
    trackEvent(`${analyticsPrefix}_clear`, {});
    onChange({ from: null, to: null });
    close();
  };
  const cancel = () => {
    trackEvent(`${analyticsPrefix}_cancel`, {});
    close();
  };

  useFocusTrap(dialogRef, open, close);

  // Enter applies the draft (#131). It is heard on the document, not on the
  // dialog, because focus can be outside: a month button that disables itself
  // drops it to the body, and "/" moves it to the search box. A focused button
  // keeps its own Enter, except a day, where Space is the tap.
  const onEnter = useLatest((e: KeyboardEvent) => {
    const button = (e.target as Element).closest?.("button");
    if (button && !button.hasAttribute("data-day-cell")) return;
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

  const triggerClass =
    triggerVariant === "pill"
      ? `inline-flex items-center gap-1.5 shrink-0 px-3.5 sm:px-4 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-all cursor-pointer ${
          isActive
            ? "border border-transparent bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
            : "border border-dashed border-[var(--color-text-muted)]/50 bg-white text-[var(--color-text-secondary)] hover:border-solid hover:border-[var(--color-orange)] hover:text-[var(--color-orange)]"
        }`
      : `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
          isActive
            ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
            : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)] hover:text-[var(--color-orange)]"
        }`;

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t("ariaLabel")}
        className={triggerClass}
      >
        <span aria-hidden>📅</span>
        <span>{triggerLabel}</span>
        {showCount && (
          <span className="tabular-nums">
            {" · "}
            {fmtCount}
          </span>
        )}
        {isActive && (
          <span aria-hidden className="opacity-80 text-xs">
            ▾
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <>
            {/* Mobile-only backdrop — taps dismiss the sheet */}
            <div
              aria-hidden
              onClick={close}
              className="fixed inset-0 z-[60] bg-black/40 sm:hidden motion-safe:animate-[picker-fade_200ms_ease-out_both]"
            />
            <div
              ref={dialogRef}
              data-date-range-popover=""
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
            >
              {/* Scrollable content area — flex-1 + overflow-y-auto so the footer
                  actions (Apply / Clear / Cancel) always pin to the sheet bottom
                  regardless of content height. Without this, on narrow viewports
                  where content exceeds 85vh the Apply button scrolls off-screen. */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden">
                {/* Mobile drag-handle indicator */}
                <div aria-hidden className="sm:hidden flex justify-center pt-2.5 pb-1">
                  <span className="block h-1 w-10 rounded-full bg-[var(--color-border)]" />
                </div>
                <div className="px-4 pt-3 pb-3.5 border-b border-[var(--color-border)] bg-gradient-to-br from-[var(--color-surface-warm)] to-white sm:pt-4 flex items-center gap-3">
                  {/* Tilted calendar tile — the popover's one playful flourish,
                      echoing the emoji-led section headers on the home page. */}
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

                {/* Quick presets — hidden on surfaces whose filter strip
                    already carries preset pills (home). */}
                {showPresets && (
                  <div className="px-4 pt-3">
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((p) => {
                        const isPresetActive = activePreset === p.key;
                        return (
                          <button
                            key={p.key}
                            type="button"
                            onClick={() => {
                              setDraft(p.range);
                              // Keep the calendar in view of what was just
                              // selected — at month end "This weekend" can
                              // land in the next month.
                              if (p.range.from) setViewMonth(monthOf(p.range.from));
                            }}
                            className={`text-xs font-semibold px-3 py-1.5 rounded-full transition-all ${
                              isPresetActive
                                ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
                                : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-orange)]/10 hover:text-[var(--color-orange)]"
                            }`}
                          >
                            {t(p.labelKey)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Range calendar — tap start, tap end; the band in between
                    fills live (hover previews it before the second tap) and
                    out-of-bounds days are disabled up front. (The original
                    two <input type="date"> fields were dropped once every
                    surface adopted the calendar — review F10.) */}
                <div className="px-4 pt-3 select-none">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      aria-label={t("prevMonth")}
                      disabled={prevMonthDisabled}
                      onClick={() => setViewMonth((m) => addMonths(m, -1))}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-base text-[var(--color-text-secondary)] hover:bg-[var(--color-orange)]/10 hover:text-[var(--color-orange)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      ‹
                    </button>
                    <span className="text-sm font-bold font-[family-name:var(--font-display)] text-[var(--color-text-primary)]">
                      {monthLabel}
                    </span>
                    <button
                      type="button"
                      aria-label={t("nextMonth")}
                      disabled={nextMonthDisabled}
                      onClick={() => setViewMonth((m) => addMonths(m, 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-base text-[var(--color-text-secondary)] hover:bg-[var(--color-orange)]/10 hover:text-[var(--color-orange)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      ›
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
                    {weekdayInitials.map((w, i) => (
                      <span key={i}>{w}</span>
                    ))}
                  </div>
                  <div className="mt-1 grid grid-cols-7 gap-y-1">
                    {buildMonthGrid(viewMonth).map((day, i) => {
                      if (!day) return <div key={`pad-${i}`} />;
                      const cell = dayCell(day, draft, hovered, bounds, today);
                      return (
                        <div
                          key={day}
                          className={
                            cell.inBand
                              ? `bg-[var(--color-orange)]/10 ${cell.bandStart ? "rounded-l-full" : ""} ${
                                  cell.bandEnd ? "rounded-r-full" : ""
                                }`
                              : ""
                          }
                        >
                          <button
                            type="button"
                            data-day-cell=""
                            aria-label={fmtFullDate(day)}
                            aria-pressed={cell.endpoint}
                            disabled={cell.disabled}
                            onClick={() => setDraft((d) => nextDraft(d, day))}
                            onMouseEnter={() => setHovered(day)}
                            onMouseLeave={() => setHovered(null)}
                            className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm transition-colors ${
                              cell.endpoint
                                ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] font-semibold text-white shadow-md shadow-[var(--color-orange)]/25"
                                : cell.disabled
                                  ? "text-[var(--color-text-muted)]/40 cursor-not-allowed"
                                  : `text-[var(--color-text-primary)] hover:bg-[var(--color-orange)]/15 ${
                                      cell.today
                                        ? "font-semibold ring-1 ring-inset ring-[var(--color-orange)]/40"
                                        : ""
                                    }`
                            }`}
                          >
                            {Number(day.slice(8))}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Range preview / validation */}
                <div className="px-4 pt-2.5 pb-3 min-h-[2rem]">
                  {status === "inverted" ? (
                    <p className="text-xs font-semibold text-red-600">{t("errInvalidRange")}</p>
                  ) : status === "outOfBounds" ? (
                    <p className="text-xs font-semibold text-red-600">
                      {t("errOutOfBounds", {
                        min: fmtDisplay(bounds.min),
                        max: bounds.max ? fmtDisplay(bounds.max) : "",
                      })}
                    </p>
                  ) : preview.kind === "sameDay" ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {fmtDisplay(preview.day)} → {fmtDisplay(preview.day)}
                      </span>{" "}
                      <span className="text-[var(--color-text-muted)]">
                        · {t("previewSameDay")}
                      </span>
                    </p>
                  ) : preview.kind === "span" ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {t("preview", {
                          from: fmtDisplay(preview.from),
                          to: fmtDisplay(preview.to),
                          nights: preview.nights,
                        })}
                      </span>
                    </p>
                  ) : preview.kind === "from" ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {t("previewOpenFrom", { date: fmtDisplay(preview.from) })}
                    </p>
                  ) : preview.kind === "until" ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {t("previewEndBy", { date: fmtDisplay(preview.to) })}
                    </p>
                  ) : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {t("previewPickRange")}
                    </p>
                  )}
                </div>
              </div>
              {/* end scrollable content */}

              {/* Footer actions — Apply is the full-width primary CTA along the
                  bottom (#129); Clear / Cancel sit as text-secondary buttons on
                  the row above. Affects desktop popover and mobile sheet.
                  flex-shrink-0: pinned outside the scrollable content area so
                  Apply is always reachable even when presets + inputs overflow
                  the 85vh max-height on small viewports. */}
              <div className="flex-shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
                <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-2">
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    onClick={clear}
                    disabled={!isActive && !isRangeActive(draft)}
                  >
                    {t("clear")}
                  </button>
                  <button
                    type="button"
                    className="text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] px-2 py-1 transition-colors"
                    onClick={cancel}
                  >
                    {t("cancel")}
                  </button>
                </div>
                <div className="px-4 pb-3">
                  <button
                    type="button"
                    className="w-full text-sm font-semibold px-4 py-2.5 rounded-full bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-lg shadow-[var(--color-orange)]/30 hover:shadow-xl hover:shadow-[var(--color-orange)]/35 hover:brightness-105 active:scale-[0.98] disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed transition-all"
                    onClick={apply}
                    disabled={!canApply}
                  >
                    {t("apply")}
                  </button>
                </div>
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
