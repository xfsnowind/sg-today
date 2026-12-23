"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { DateFilter } from "@sg-today/types";
import { useNow } from "@/lib/render-clock";

type TFunc = (key: string) => string;

export function getDateLabels(now: Date, t?: TFunc): { value: DateFilter; label: string }[] {
  const sgtDow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" })).getDay();
  const isWeekend = sgtDow === 0 || sgtDow === 6;
  const label = (key: string, fallback: string) => (t ? t(key) : fallback);

  return [
    { value: "today", label: label("today", "Today") },
    { value: "tomorrow", label: label("tomorrow", "Tomorrow") },
    { value: "weekend", label: label("weekend", "This Weekend") },
    ...(isWeekend
      ? [{ value: "next-week" as DateFilter, label: label("nextWeek", "Next Week") }]
      : [{ value: "week" as DateFilter, label: label("week", "This Week") }]),
    { value: "past", label: label("past", "Past Events") },
  ];
}

interface DatePillsProps {
  /** Active preset — null when a custom from/to range is applied (issue #45), which deselects every pill. */
  active: DateFilter | null;
  onChange: (filter: DateFilter) => void;
  mockNow?: Date;
  /**
   * Live event count for the currently-active filter combination. When > 0,
   * the active pill shows it as a `· {count}` suffix (e.g. `Today · 78`).
   * Inactive pills stay short. Single source of truth for the count vs.
   * stuffing it into a separate label line above the strip — the count is
   * the "what does my current filter return" cue, integrated with the
   * primary control rather than orphaned as small caption text.
   */
  count?: number;
  /**
   * Issue #45 redesign: rendered inside the pill row right after the pills /
   * overflow button (the date-range trigger lives here so it reads as a
   * sibling of the presets, not an orphan at the far edge of the strip).
   * Its width is reserved in the overflow measurement, so pills collapse
   * into "More" before crowding it.
   */
  trailing?: React.ReactNode;
}

export function DatePills({ active, onChange, mockNow, count, trailing }: DatePillsProps) {
  const t = useTranslations("filters");
  // Render clock: the pill labels carry the date ("Today · Wed 3"), and a
  // prerendered page must label them as its HTML did (lib/render-clock.tsx).
  const clock = useNow();
  const options = useMemo(() => getDateLabels(mockNow ?? clock, t), [mockNow, clock, t]);
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(options.length);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const overflowListId = useId();

  useEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const compute = () => {
      const containerWidth = container.clientWidth;
      // Skip when not laid out yet (e.g. jsdom in tests, or display:none).
      // Falling through here would collapse every pill into "More".
      if (containerWidth === 0) return;
      const buttons = Array.from(measure.children) as HTMLElement[];
      const moreButton = buttons[buttons.length - 1];
      const pills = buttons.slice(0, options.length);
      const moreWidth = moreButton.offsetWidth;
      const gap = 8;

      // The trailing slot (date-range trigger) shares the row — reserve its
      // live width so pills overflow into "More" before crowding it.
      const trailingWidth = trailingRef.current ? trailingRef.current.offsetWidth + gap : 0;
      const available = containerWidth - trailingWidth;

      let total = 0;
      for (let i = 0; i < pills.length; i++) {
        total += pills[i].offsetWidth + (i > 0 ? gap : 0);
      }
      if (total <= available) {
        setVisibleCount(pills.length);
        return;
      }
      const budget = available - moreWidth - gap;
      let used = 0;
      let count = 0;
      for (let i = 0; i < pills.length; i++) {
        const next = used + pills[i].offsetWidth + (count > 0 ? gap : 0);
        if (next > budget) break;
        used = next;
        count = i + 1;
      }
      setVisibleCount(count);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(container);
    // The trigger's label grows when a range is applied ("11 Jul → 12 Jul · N")
    // — re-measure so the pills give way. `trailing` sits in the deps so a
    // slot that mounts on a later render still gets observed (review F14).
    if (trailingRef.current) ro.observe(trailingRef.current);
    return () => ro.disconnect();
  }, [options, trailing]);

  // Always make sure the active pill is visible. If it's been pushed into the
  // overflow group, swap it with the last visible pill so users see their
  // current selection.
  const { visible, overflow } = useMemo(() => {
    const activeIndex = options.findIndex((o) => o.value === active);
    if (activeIndex >= visibleCount && visibleCount > 0) {
      const swapped = [...options];
      [swapped[visibleCount - 1], swapped[activeIndex]] = [
        swapped[activeIndex],
        swapped[visibleCount - 1],
      ];
      return { visible: swapped.slice(0, visibleCount), overflow: swapped.slice(visibleCount) };
    }
    return { visible: options.slice(0, visibleCount), overflow: options.slice(visibleCount) };
  }, [options, active, visibleCount]);

  // More opens a list of filter buttons, so it is a disclosure, not an ARIA
  // menu (#357): no aria-haspopup, aria-controls names the list, Tab walks
  // into it, and Escape closes it and puts focus back on More.
  const closeOnEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !overflowOpen) return;
    setOverflowOpen(false);
    moreRef.current?.focus();
  };

  const pillClass = (isActive: boolean) =>
    `shrink-0 px-3.5 sm:px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
      isActive
        ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
        : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]/80"
    }`;

  const showCount = count != null && count > 0;
  const fmtCount = showCount ? count.toLocaleString("en-SG") : "";

  return (
    <div className="relative">
      {/* Hidden measurement layer — renders every pill at its natural width
          plus a "More" button so the layout effect can pick a fitting count.
          The would-be-active pill mirrors its real wider form (with the
          count suffix) so width estimation matches what's actually rendered.
          Wrapped in a 0×0 overflow-hidden container so its width doesn't leak
          into the document's horizontal scrollable overflow. */}
      <div className="absolute top-0 left-0 w-0 h-0 overflow-hidden pointer-events-none">
        <div ref={measureRef} aria-hidden="true" className="flex gap-2">
          {options.map((opt) => (
            <span key={opt.value} className={pillClass(false)}>
              {opt.label}
              {showCount && opt.value === active ? ` · ${fmtCount}` : ""}
            </span>
          ))}
          <span className={pillClass(false)}>{t("more")}</span>
        </div>
      </div>

      {/* Mobile keeps the original horizontal scroll; desktop collapses overflow. */}
      <div
        ref={containerRef}
        className="flex flex-row gap-2 overflow-x-auto sm:overflow-visible scrollbar-hide"
      >
        {visible.map((opt) => {
          const isActive = active === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChange(opt.value)}
              className={pillClass(isActive)}
            >
              {opt.label}
              {isActive && showCount && (
                <>
                  {" · "}
                  <span className="tabular-nums">{fmtCount}</span>
                </>
              )}
            </button>
          );
        })}
        {overflow.length > 0 && (
          <div className="relative shrink-0" onKeyDown={closeOnEscape}>
            <button
              ref={moreRef}
              type="button"
              onClick={() => setOverflowOpen((v) => !v)}
              aria-expanded={overflowOpen}
              aria-controls={overflowOpen ? overflowListId : undefined}
              className={pillClass(false)}
            >
              {t("more")}
            </button>
            {overflowOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setOverflowOpen(false)} />
                <div
                  id={overflowListId}
                  className="absolute right-0 top-full mt-1 z-50 min-w-[160px] rounded-lg border border-[var(--color-border)] bg-white py-1 shadow-lg"
                >
                  {overflow.map((opt) => {
                    const isActive = active === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          onChange(opt.value);
                          setOverflowOpen(false);
                        }}
                        className={`w-full px-3 py-1.5 text-left text-sm transition-colors ${
                          isActive
                            ? "text-[var(--color-orange)] font-semibold"
                            : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
        {trailing && (
          <div ref={trailingRef} className="shrink-0">
            {trailing}
          </div>
        )}
      </div>
    </div>
  );
}
