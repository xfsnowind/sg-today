"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { TIME_SECTIONS, type DateView, type Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import type { Locale } from "@/i18n/routing";
import { EventGrid } from "./event-grid";
import { cardSections, dayAfter, hasDaySections, orderCards } from "@/lib/events/sections";
import { localeToBCP47 } from "@/lib/format-date";
import { useRenderClock } from "@/lib/render-clock";

const DEFAULT_VISIBLE = 10; // 5 rows of 2 columns

function CollapsibleSection({
  icon,
  label,
  events,
  total,
  isPast,
  dateFilter,
  priorityCount = 0,
  markEnded = false,
}: {
  icon: string;
  label: string;
  events: Event[];
  /** Events of the section, those that are not in `events` yet included. */
  total: number;
  isPast: boolean;
  dateFilter?: DateView;
  priorityCount?: number;
  markEnded?: boolean;
}) {
  const t = useTranslations("timeSection");
  const [expanded, setExpanded] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef(false);
  const gridId = useId();
  // Only mark individual ended cards when the section as a whole is NOT already
  // marked ended: `isPast` already dims it to 60% and badges the heading, and a
  // second grey layer per card compounds to ~0.42 opacity.
  const dimEnded = markEnded && !isPast;
  const visible = expanded ? events : events.slice(0, DEFAULT_VISIBLE);
  const hasMore = total > DEFAULT_VISIBLE;
  const hiddenCount = total - DEFAULT_VISIBLE;

  const toggle = (surface: "top" | "bottom") => {
    trackEvent("time_section_expand", {
      section: label,
      total_events: total,
      was_expanded: expanded,
      surface,
    });
    // Schedule the post-collapse scroll only when the bottom button is
    // collapsing the section. The actual scrollIntoView runs in a layout
    // effect so React has finished committing the shrunken DOM first.
    if (expanded && surface === "bottom") {
      pendingScroll.current = true;
    }
    setExpanded(!expanded);
  };

  // After collapse from the bottom, anchor the section's tail to the
  // viewport bottom — the user was reading the last events and clicked
  // Show less to move on, not to teleport back to the heading they
  // already scrolled past. Skip the scroll when this is the last visible
  // section in document flow: scrollIntoView({block:"end"}) would yank
  // the footer + LoadMore button into view, which is worse than the
  // natural collapse position.
  useLayoutEffect(() => {
    if (!expanded && pendingScroll.current) {
      pendingScroll.current = false;
      const node = bottomRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const remainingSpace = document.documentElement.scrollHeight - (rect.bottom + window.scrollY);
      if (remainingSpace < 200) return;
      node.scrollIntoView?.({ behavior: "smooth", block: "end" });
    }
  }, [expanded]);

  return (
    <section className={isPast ? "opacity-60" : ""} aria-label={label}>
      {/* Section header */}
      <div className="flex items-baseline justify-between mb-6">
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-2xl sm:text-3xl tracking-tight text-[var(--color-text-primary)]">
          <span className="mr-2">{icon}</span>
          {label}
          <span className="ml-3 text-base font-normal text-[var(--color-text-muted)]">{total}</span>
          {isPast && (
            <span className="ml-3 text-xs font-medium px-2.5 py-1 rounded-full bg-gray-100 text-[var(--color-text-muted)] align-middle">
              {t("ended")}
            </span>
          )}
        </h2>
        {hasMore && (
          <button
            onClick={() => toggle("top")}
            aria-expanded={expanded}
            aria-controls={gridId}
            className="text-sm font-medium text-[var(--color-orange)] hover:text-[var(--color-orange-light)] transition-colors cursor-pointer"
          >
            {expanded ? t("showLess") : t("viewAll", { count: total })}
          </button>
        )}
      </div>
      <div id={gridId}>
        <EventGrid
          events={visible}
          dateFilter={dateFilter}
          priorityCount={priorityCount}
          markEnded={dimEnded}
        />
      </div>
      {hasMore && (
        <div ref={bottomRef} className="mt-6 flex justify-center scroll-mb-8">
          {expanded ? (
            // aria-label disambiguates this from the top "Show less" button
            // for screen-reader users navigating by buttons.
            <button
              onClick={() => toggle("bottom")}
              aria-expanded={expanded}
              aria-controls={gridId}
              aria-label={t("collapseAria", { label })}
              className="text-sm font-medium text-[var(--color-orange)] hover:text-[var(--color-orange-light)] transition-colors cursor-pointer"
            >
              {t("showLess")}
            </button>
          ) : (
            <button
              onClick={() => toggle("bottom")}
              aria-expanded={expanded}
              aria-controls={gridId}
              className="px-6 py-2.5 rounded-3xl text-sm font-medium text-[var(--color-orange)] bg-[var(--color-orange)]/5 border border-[var(--color-orange)]/20 transition-colors hover:bg-[var(--color-orange)]/10 hover:shadow-[0_0_16px_rgba(255,107,53,0.15)] cursor-pointer"
            >
              {t("showMore", { count: hiddenCount })}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function formatDateLabel(
  dateKey: string,
  todayLabel: string,
  tomorrowLabel: string,
  locale: Locale,
  now: Date,
): string {
  if (dateKey === dayAfter(now, 0)) return todayLabel;
  if (dateKey === dayAfter(now, 1)) return tomorrowLabel;

  // zh: "周六，6月14日"; en: "Saturday, 14 Jun".
  const [year, month, day] = dateKey.split("-").map(Number);
  const d = new Date(year, month - 1, day);
  const tag = localeToBCP47(locale);
  const weekday = d.toLocaleDateString(tag, { weekday: "long" });
  const dayMonth = d.toLocaleDateString(tag, { day: "numeric", month: "short" });
  return locale === "zh" ? `${weekday}，${dayMonth}` : `${weekday}, ${dayMonth}`;
}

const DAY_ICONS: Record<string, string> = {
  Monday: "📅",
  Tuesday: "📅",
  Wednesday: "📅",
  Thursday: "📅",
  Friday: "🎉",
  Saturday: "🎊",
  Sunday: "☀️",
};

function getDayIcon(dateKey: string, isToday: boolean, isTomorrow: boolean): string {
  if (isToday) return "📍";
  if (isTomorrow) return "🔜";
  const [year, month, day] = dateKey.split("-").map(Number);
  const d = new Date(year, month - 1, day);
  const weekday = d.toLocaleDateString("en-US", { weekday: "long" });
  return DAY_ICONS[weekday] ?? "📅";
}

export function TimeSections({
  events,
  leftOut = {},
  dateFilter = "today",
  rangeStartKey,
  markEnded = false,
}: {
  events: Event[];
  /** How many events of each section to count that are not in `events`, by the section's id. */
  leftOut?: Record<string, number>;
  dateFilter?: DateView;
  /**
   * Show events that have already finished as visibly over (greyed, "Ended")
   * instead of assuming every row is attendable. Set when a search is active —
   * the only case where getEvents keeps ended rows outside the "today" window.
   * Reported 2026-09-12 on /?date=weekend&category=tech&search=ai, where three
   * of five matches had ended and simply vanished from the list.
   */
  markEnded?: boolean;
  /**
   * Issue #45: first visible SGT day (YYYY-MM-DD) of a custom from/to range.
   * Events whose start_time falls before it are bucketed under this day —
   * the custom-range analogue of getRangeStartDateKey's weekend/week clamp.
   */
  rangeStartKey?: string;
}) {
  const t = useTranslations("timeSection");
  const locale = useLocale() as Locale;
  const todayLabel = t("today");
  const tomorrowLabel = t("tomorrow");
  // Every "now" here reads the render clock: a prerendered page must sort and
  // bucket identically at hydration and in its HTML (lib/render-clock.tsx).
  const { now, live } = useRenderClock();

  // Sorted here and not where the events are read: the HTML's list and the one the browser
  // reads hours later get one order at one clock, so no card moves when the second arrives.
  // `now` is left out of the dependencies on purpose. Sorted again on each tick of the
  // clock, a card whose event had just ended left its place while someone read it (#855).
  const cards = useMemo(
    () => orderCards(events, dateFilter, { now, from: rangeStartKey, endedLast: markEnded }),
    [events, dateFilter, rangeStartKey, markEnded, live],
  );
  const sections = useMemo(
    () => cardSections(cards, dateFilter, { now, from: rangeStartKey }),
    [cards, dateFilter, now, rangeStartKey],
  );
  if (sections.length === 0) return null;

  const headingOf = (id: string) => {
    if (hasDaySections(dateFilter)) {
      const label = formatDateLabel(id, todayLabel, tomorrowLabel, locale, now);
      return { label, icon: getDayIcon(id, label === todayLabel, label === tomorrowLabel) };
    }
    const part = TIME_SECTIONS.find((section) => section.id === id)!;
    return { label: t(part.id), icon: part.icon };
  };

  return (
    <div className="flex flex-col gap-14">
      {sections.map((section, idx) => (
        <CollapsibleSection
          key={section.id}
          {...headingOf(section.id)}
          events={section.events}
          total={section.events.length + (leftOut[section.id] ?? 0)}
          isPast={section.isPast}
          dateFilter={dateFilter}
          priorityCount={idx === 0 ? 2 : 0}
          markEnded={markEnded}
        />
      ))}
    </div>
  );
}
