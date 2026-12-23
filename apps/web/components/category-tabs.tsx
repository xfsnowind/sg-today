"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CATEGORIES } from "@sg-today/types";

interface CategoryTabsProps {
  active: string;
  onChange: (categoryId: string) => void;
}

export function CategoryTabs({ active, onChange }: CategoryTabsProps) {
  const t = useTranslations("filters");
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState<number>(CATEGORIES.length);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const overflowListId = useId();

  useEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const compute = () => {
      const containerWidth = container.clientWidth;
      if (containerWidth === 0) return;
      const buttons = Array.from(measure.children) as HTMLElement[];
      const moreButton = buttons[buttons.length - 1];
      const pills = buttons.slice(0, CATEGORIES.length);
      const moreWidth = moreButton.offsetWidth;
      const gap = 8;

      let total = 0;
      for (let i = 0; i < pills.length; i++) {
        total += pills[i].offsetWidth + (i > 0 ? gap : 0);
      }
      if (total <= containerWidth) {
        setVisibleCount(pills.length);
        return;
      }
      const budget = containerWidth - moreWidth - gap;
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
    return () => ro.disconnect();
  }, []);

  const { visible, overflow } = useMemo(() => {
    const activeIndex = CATEGORIES.findIndex((c) => c.id === active);
    if (activeIndex >= visibleCount && visibleCount > 0) {
      const swapped = [...CATEGORIES];
      [swapped[visibleCount - 1], swapped[activeIndex]] = [
        swapped[activeIndex],
        swapped[visibleCount - 1],
      ];
      return { visible: swapped.slice(0, visibleCount), overflow: swapped.slice(visibleCount) };
    }
    return {
      visible: CATEGORIES.slice(0, visibleCount),
      overflow: CATEGORIES.slice(visibleCount),
    };
  }, [active, visibleCount]);

  // More opens a list of filter buttons, so it is a disclosure, not an ARIA
  // menu (#357): no aria-haspopup, aria-controls names the list, Tab walks
  // into it, and Escape closes it and puts focus back on More.
  const closeOnEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !overflowOpen) return;
    setOverflowOpen(false);
    moreRef.current?.focus();
  };

  const pillClass = (isActive: boolean) =>
    `shrink-0 flex items-center gap-1 sm:gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
      isActive
        ? "bg-[var(--color-text-primary)] text-white"
        : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-gray-200"
    }`;

  // A labelled group of toggle buttons, not a tablist (#412): these filter the
  // list below, which is no tabpanel, and a declared tab owes the reader arrow
  // keys, a roving tabindex and an aria-controls panel — none of which this bar
  // had, so screen readers announced "tab 1 of 9" and the arrow keys did
  // nothing. A group also legitimately holds the More disclosure, which a
  // tablist may not. Same shape as the /concerts and /exhibitions filter chips.
  return (
    <div className="relative" role="group" aria-label={t("eventCategoriesAriaLabel")}>
      {/* 0×0 overflow-hidden wrapper so the measurement ghost's natural width
          doesn't leak into the document's horizontal scrollable overflow. The
          ghost's children still report correct offsetWidth for the layout
          calculation in compute(). */}
      <div className="absolute top-0 left-0 w-0 h-0 overflow-hidden pointer-events-none">
        <div ref={measureRef} aria-hidden="true" className="flex gap-2">
          {CATEGORIES.map((cat) => (
            <span key={`m-${cat.id}`} className={pillClass(false)}>
              <span className="text-base">{cat.icon}</span>
              <span>{t(cat.id)}</span>
            </span>
          ))}
          <span className={pillClass(false)}>{t("more")}</span>
        </div>
      </div>

      <div
        ref={containerRef}
        className="flex flex-row gap-2 overflow-x-auto sm:overflow-visible scrollbar-hide"
      >
        {visible.map((cat) => {
          const isActive = active === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChange(cat.id)}
              className={pillClass(isActive)}
            >
              <span className="text-base">{cat.icon}</span>
              <span>{t(cat.id)}</span>
            </button>
          );
        })}
        {overflow.length > 0 && (
          <div className="relative" onKeyDown={closeOnEscape}>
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
                  className="absolute right-0 top-full mt-1 z-50 min-w-[180px] rounded-lg border border-[var(--color-border)] bg-white py-1 shadow-lg"
                >
                  {overflow.map((cat) => {
                    const isActive = active === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        // The same filter, just relocated: the active category
                        // is swapped into the visible row above, so this is
                        // false unless the row holds nothing at all.
                        aria-pressed={isActive}
                        onClick={() => {
                          onChange(cat.id);
                          setOverflowOpen(false);
                        }}
                        className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-sm transition-colors ${
                          isActive
                            ? "text-[var(--color-orange)] font-semibold"
                            : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]"
                        }`}
                      >
                        <span className="text-base">{cat.icon}</span>
                        <span>{t(cat.id)}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
