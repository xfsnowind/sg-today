"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations, useLocale } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import { isValidIsoDay, sgtDayOf } from "@sg-today/types";
import { formatMonthDay, localeToBCP47 } from "@/lib/format-date";
import { computeTrapTarget } from "./report-modal";
import type { Locale } from "@/i18n/routing";
import { useNow } from "@/lib/render-clock";

export interface DateRange {
  from: string | null; // YYYY-MM-DD
  to: string | null;
}

/**
 * Parse raw `?from=`/`?to=` URL params into a DateRange (issue #45 —
 * "malformed params are ignored on load"). Each bound must be a real
 * calendar day (shape-valid non-dates like "2026-13-01" reach Invalid Date
 * and throw in the calendar's Intl formatters), and an inverted pair
 * (from > to) is dropped whole — it describes an empty window the picker
 * can't even represent.
 */
export function parseRangeParams(from: string | null, to: string | null): DateRange {
  const f = isValidIsoDay(from) ? from : null;
  const t = isValidIsoDay(to) ? to : null;
  if (f && t && f > t) return { from: null, to: null };
  return { from: f, to: t };
}

// Desktop dialog geometry — POPOVER_WIDTH must match the w-[320px] class on
// the dialog. Used to clamp the fixed-position anchor to the viewport.
const POPOVER_WIDTH = 320;
const VIEWPORT_GUTTER = 8;

function fmtIso(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d.getTime());
  out.setUTCDate(out.getUTCDate() + n);
  return out;
}

function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function nightCount(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 86_400_000));
}

// --- Range-calendar helpers -------------------------------------------

/** YYYY-MM of an ISO day. */
function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

function firstOfMonth(ym: string): Date {
  return new Date(`${ym}-01T00:00:00Z`);
}

function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/**
 * Month cells as ISO days padded with nulls to full Monday-start weeks
 * (Monday-start matches the site's Mon→Sun "This Week" filter).
 */
function buildMonthGrid(ym: string): (string | null)[] {
  const first = firstOfMonth(ym);
  const daysInMonth = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${ym}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

interface Preset {
  key: string;
  labelKey: string;
  build: () => DateRange;
}

function buildPresets(now: Date): Preset[] {
  const todayIso = sgtDayOf(now);
  const today = isoToDate(todayIso);
  const dow = today.getUTCDay(); // 0 = Sun
  const daysToSat = (6 - dow + 7) % 7;
  const sat = addDays(today, daysToSat);
  const sun = addDays(sat, 1);
  return [
    {
      key: "today",
      labelKey: "today",
      build: () => ({ from: todayIso, to: todayIso }),
    },
    {
      key: "weekend",
      labelKey: "thisWeekend",
      build: () => ({ from: fmtIso(sat), to: fmtIso(sun) }),
    },
    {
      key: "next7",
      labelKey: "next7days",
      build: () => ({ from: todayIso, to: fmtIso(addDays(today, 7)) }),
    },
    {
      key: "next30",
      labelKey: "next30days",
      build: () => ({ from: todayIso, to: fmtIso(addDays(today, 30)) }),
    },
  ];
}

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
 * (`{prefix}_open/apply/clear/cancel` event names), `mockNow` (dev/e2e
 * clock override for the presets), `count` (live result count suffixed
 * onto the active trigger, audit #121 pattern), `disablePast` +
 * `maxAheadDays` (issue #45 bounds — both surfaces clamp to
 * [today, today+30d]; omitting them keeps the legacy −30d floor).
 */
export function DateRangePicker({
  value,
  onChange,
  i18nNamespace,
  analyticsPrefix,
  mockNow,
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
  mockNow?: Date;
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

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    setMounted(true);
    // matchMedia is not implemented in JSDOM; gate the listener so tests
    // don't blow up while still working in real browsers.
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 640px)");
    const handler = () => setIsDesktop(mq.matches);
    handler();
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    if (!open || !isDesktop) return;
    const update = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      // Clamp to the right viewport edge (review F7): the home trigger sits
      // at the END of a non-wrapping pill row, so at 640–930px viewports a
      // raw r.left pushes the dialog off-screen — fixed-position overflow
      // creates no scrollbar, leaving the far columns unreachable.
      const left = Math.max(
        VIEWPORT_GUTTER,
        Math.min(r.left, window.innerWidth - POPOVER_WIDTH - VIEWPORT_GUTTER),
      );
      setAnchor({ top: r.bottom + 8, left });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, isDesktop]);

  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(e: PointerEvent) {
      const target = e.target as Element | null;
      if (!target) return;
      // Inside the trigger button or the portalled dialog → keep open
      if (rootRef.current?.contains(target)) return;
      if (target.closest("[data-date-range-popover]")) return;
      setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
      // FE-1 (round-7): trap Tab within the dialog. `role="dialog"` +
      // `aria-modal` promise focus stays inside; without a trap, Tab walks the
      // page behind the (mobile-backdropped) sheet. Reuses the report-modal
      // trap decision — pulls focus back to the near edge if it escaped.
      if (e.key === "Tab") {
        const panel = dialogRef.current;
        if (!panel) return;
        const focusables = panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const insidePanel = active === panel || (!!active && panel.contains(active));
        const target = computeTrapTarget({
          active,
          first,
          last,
          panel,
          shiftKey: e.shiftKey,
          insidePanel,
        });
        if (target) {
          e.preventDefault();
          target.focus();
        }
        return;
      }
      if (e.key === "Enter") {
        // #131 keyboard fast-commit, re-created at dialog level now that the
        // calendar replaced the two native inputs (review F10). Non-day
        // buttons (Apply / Clear / Cancel / month nav / trigger) keep their
        // native Enter activation; a focused day cell cedes Enter to the
        // fast-commit — Space still toggles it.
        const btn = (e.target as HTMLElement | null)?.closest?.("button");
        if (btn && !btn.hasAttribute("data-day-cell")) return;
        if (enterApplyRef.current()) e.preventDefault();
      }
    }
    document.addEventListener("pointerdown", onDocPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // FE-1 (round-7): move focus INTO the dialog when it opens (so the screen
  // reader enters it and Tab is trapped there, not on the page behind the
  // sheet), and restore focus to the trigger on close.
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    // Defer to the tick after the portal mounts so dialogRef is populated.
    const id = setTimeout(() => dialogRef.current?.focus(), 0);
    return () => {
      clearTimeout(id);
      trigger?.focus?.();
    };
  }, [open]);

  // The document-level keydown above registers once per open; the ref keeps
  // its view of the draft fresh without re-subscribing on every keystroke.
  const enterApplyRef = useRef<() => boolean>(() => false);

  // Clock snapshot — re-derived every time the popover opens (review F11):
  // memoizing on mockNow alone froze todayIso/presets at mount, so a tab
  // left open across SGT midnight kept yesterday as the disablePast floor
  // (yesterday stayed pickable, the today-ring sat on the wrong cell).
  // Seeded from the render clock so the first render matches prerendered HTML
  // (lib/render-clock.tsx); the open effect below takes the real time.
  const renderNow = useNow();
  const [clockNow, setClockNow] = useState(() => mockNow ?? renderNow);
  useEffect(() => {
    if (open) setClockNow(mockNow ?? new Date());
  }, [open, mockNow]);
  const presets = useMemo(() => buildPresets(clockNow), [clockNow]);
  const todayIso = useMemo(() => sgtDayOf(clockNow), [clockNow]);
  const minDateIso = disablePast ? todayIso : fmtIso(addDays(isoToDate(todayIso), -30));
  const maxDateIso =
    maxAheadDays != null ? fmtIso(addDays(isoToDate(todayIso), maxAheadDays)) : undefined;

  // Calendar state — which month is on screen, and the hovered day for the
  // live range preview between "start picked" and "end picked".
  const [viewMonth, setViewMonth] = useState(() => monthOf(value.from ?? todayIso));
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setViewMonth(monthOf(value.from ?? todayIso));
      setHoverIso(null);
    }
  }, [open, value, todayIso]);

  const fmtDisplay = (iso: string) => formatMonthDay(isoToDate(iso), locale);

  // Calendar derivations.
  // All three formatters pin timeZone to UTC: the day cells are UTC-midnight
  // instants, so the browser's local zone would shift every label one day
  // west of SGT (June header over a July grid, aria-labels a day early) for
  // overseas visitors. Review F2.
  const localeTag = localeToBCP47(locale);
  const fmtFullDate = (iso: string) =>
    new Intl.DateTimeFormat(localeTag, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(isoToDate(iso));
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
  const prevMonthDisabled = viewMonth <= monthOf(minDateIso);
  const nextMonthDisabled = !!maxDateIso && viewMonth >= monthOf(maxDateIso);

  // Tap start → tap end. Tapping earlier than the pending start restarts the
  // range, so an invalid from > to draft is unrepresentable here.
  const onDayClick = (iso: string) => {
    setDraft((d) => {
      // A to-only draft (shared "?to=" URL) keeps its committed upper bound:
      // the first tap fills the missing start when it fits, instead of
      // silently discarding `to` (review F13). A tap past `to` restarts.
      if (!d.from && d.to) {
        return iso <= d.to ? { from: iso, to: d.to } : { from: iso, to: null };
      }
      if (!d.from || d.to) return { from: iso, to: null };
      if (iso < d.from) return { from: iso, to: null };
      return { from: d.from, to: iso };
    });
  };

  const isActive = !!value.from || !!value.to;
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

  const isDirty = draft.from !== value.from || draft.to !== value.to;
  const orderValid = !draft.from || !draft.to || draft.from <= draft.to;
  // One bounds predicate for the day cells AND the draft validation (review
  // F15 — the two had drifted: the draft check skipped the floor when
  // disablePast was off, silently accepting a stale URL value older than
  // any day the calendar can display).
  const selectableDay = (d: string) => d >= minDateIso && (!maxDateIso || d <= maxDateIso);
  const boundOk = (d: string | null) => !d || selectableDay(d);
  const inBounds = boundOk(draft.from) && boundOk(draft.to);
  const draftValid = orderValid && inBounds;
  const draftNights = draft.from && draft.to ? nightCount(draft.from, draft.to) : 0;

  const matchingPreset = presets.find(
    (p) => p.build().from === draft.from && p.build().to === draft.to,
  )?.key;

  const apply = () => {
    if (isDirty && draftValid) {
      trackEvent(`${analyticsPrefix}_apply`, {
        from: draft.from ?? "",
        to: draft.to ?? "",
        nights: draftNights,
        preset: matchingPreset ?? "custom",
      });
      onChange(draft);
    }
    setOpen(false);
  };
  const clear = () => {
    trackEvent(`${analyticsPrefix}_clear`, {});
    setDraft({ from: null, to: null });
    onChange({ from: null, to: null });
    setOpen(false);
  };
  const cancel = () => {
    trackEvent(`${analyticsPrefix}_cancel`, {});
    setOpen(false);
  };
  const openPicker = () => {
    setOpen((o) => {
      const next = !o;
      if (next) trackEvent(`${analyticsPrefix}_open`, {});
      return next;
    });
  };

  // Refresh the Enter fast-commit's view of the draft on every render (the
  // keydown listener itself only re-registers when `open` flips).
  useEffect(() => {
    enterApplyRef.current = () => {
      if (isDirty && draftValid) {
        apply();
        return true;
      }
      return false;
    };
  });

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
        onClick={openPicker}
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
        mounted &&
        createPortal(
          <>
            {/* Mobile-only backdrop — taps dismiss the sheet */}
            <div
              aria-hidden
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-[60] bg-black/40 sm:hidden motion-safe:animate-[picker-fade_200ms_ease-out_both]"
            />
            <div
              ref={(el) => {
                dialogRef.current = el;
                // Allow outside-click handler to recognize the portalled dialog
                // as "inside" by mirroring it onto rootRef's data attribute.
                if (el) el.setAttribute("data-date-range-popover", "");
              }}
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              aria-label={t("ariaDialog")}
              style={
                isDesktop && anchor
                  ? { top: `${anchor.top}px`, left: `${anchor.left}px` }
                  : undefined
              }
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
                        const isPresetActive = matchingPreset === p.key;
                        return (
                          <button
                            key={p.key}
                            type="button"
                            onClick={() => {
                              const built = p.build();
                              setDraft(built);
                              // Keep the calendar in view of what was just
                              // selected — at month end "This weekend" can
                              // land in the next month.
                              if (built.from) setViewMonth(monthOf(built.from));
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
                    {buildMonthGrid(viewMonth).map((iso, i) => {
                      if (!iso) return <div key={`pad-${i}`} />;
                      const isEndpoint = iso === draft.from || iso === draft.to;
                      // Band end: committed `to`, else the hovered day while
                      // the second tap is pending.
                      const bandEnd =
                        draft.to ??
                        (draft.from && hoverIso && hoverIso > draft.from ? hoverIso : null);
                      const inBand =
                        !!draft.from &&
                        !!bandEnd &&
                        draft.from !== bandEnd &&
                        iso >= draft.from &&
                        iso <= bandEnd;
                      const disabled = !selectableDay(iso);
                      return (
                        <div
                          key={iso}
                          className={
                            inBand
                              ? `bg-[var(--color-orange)]/10 ${iso === draft.from ? "rounded-l-full" : ""} ${
                                  iso === bandEnd ? "rounded-r-full" : ""
                                }`
                              : ""
                          }
                        >
                          <button
                            type="button"
                            data-day-cell=""
                            aria-label={fmtFullDate(iso)}
                            aria-pressed={isEndpoint}
                            disabled={disabled}
                            onClick={() => onDayClick(iso)}
                            onMouseEnter={() => setHoverIso(iso)}
                            onMouseLeave={() => setHoverIso((h) => (h === iso ? null : h))}
                            className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm transition-colors ${
                              isEndpoint
                                ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] font-semibold text-white shadow-md shadow-[var(--color-orange)]/25"
                                : disabled
                                  ? "text-[var(--color-text-muted)]/40 cursor-not-allowed"
                                  : `text-[var(--color-text-primary)] hover:bg-[var(--color-orange)]/15 ${
                                      iso === todayIso
                                        ? "font-semibold ring-1 ring-inset ring-[var(--color-orange)]/40"
                                        : ""
                                    }`
                            }`}
                          >
                            {Number(iso.slice(8))}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Range preview / validation */}
                <div className="px-4 pt-2.5 pb-3 min-h-[2rem]">
                  {!orderValid ? (
                    <p className="text-xs font-semibold text-red-600">{t("errInvalidRange")}</p>
                  ) : !inBounds ? (
                    <p className="text-xs font-semibold text-red-600">
                      {t("errOutOfBounds", {
                        min: fmtDisplay(minDateIso),
                        max: maxDateIso ? fmtDisplay(maxDateIso) : "",
                      })}
                    </p>
                  ) : draft.from && draft.to ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {draftNights === 0 ? (
                        <>
                          <span className="font-semibold text-[var(--color-text-primary)]">
                            {fmtDisplay(draft.from)} → {fmtDisplay(draft.to)}
                          </span>{" "}
                          <span className="text-[var(--color-text-muted)]">
                            · {t("previewSameDay")}
                          </span>
                        </>
                      ) : (
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {t("preview", {
                            from: fmtDisplay(draft.from),
                            to: fmtDisplay(draft.to),
                            nights: draftNights,
                          })}
                        </span>
                      )}
                    </p>
                  ) : draft.from ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {t("previewOpenFrom", { date: fmtDisplay(draft.from) })}
                    </p>
                  ) : draft.to ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {t("previewEndBy", { date: fmtDisplay(draft.to) })}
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
                    disabled={!isActive && !draft.from && !draft.to}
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
                    disabled={!isDirty || !draftValid}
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
