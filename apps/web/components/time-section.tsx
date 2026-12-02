"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { TIME_SECTIONS } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import type { Locale } from "@/i18n/routing";
import { EventGrid } from "./event-grid";
import { compareForDisplay, getSingaporeHour, isAllDayEvent } from "@/lib/event-utils";
import { localeToBCP47 } from "@/lib/format-date";
import { useNow } from "@/lib/render-clock";

const DEFAULT_VISIBLE = 10; // 5 rows of 2 columns

function CollapsibleSection({
  icon,
  label,
  events,
  isPast,
  dateFilter,
  priorityCount = 0,
  markEnded = false,
}: {
  icon: string;
  label: string;
  events: Event[];
  isPast: boolean;
  dateFilter?: string;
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
  // Imaged cards first, sold out last, ended (when marked) last of all; stable
  // so each tier stays chronological. The order and each card's Ended badge
  // read the same render clock (lib/render-clock.tsx), so a prerendered page
  // sorts at hydration exactly as its HTML did, and both move together on the
  // clock's 10-minute tick.
  const now = useNow();
  const sorted = useMemo(
    () => [...events].sort((a, b) => compareForDisplay(a, b, dimEnded ? now.getTime() : undefined)),
    [events, dimEnded, now],
  );
  const visible = expanded ? sorted : sorted.slice(0, DEFAULT_VISIBLE);
  const hasMore = events.length > DEFAULT_VISIBLE;
  const hiddenCount = events.length - DEFAULT_VISIBLE;

  const toggle = (surface: "top" | "bottom") => {
    trackEvent("time_section_expand", {
      section: label,
      total_events: events.length,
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
          <span className="ml-3 text-base font-normal text-[var(--color-text-muted)]">
            {events.length}
          </span>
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
            {expanded ? t("showLess") : t("viewAll", { count: events.length })}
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

/** Whether a section should show "Ended" badge — only for today's events */
export function isSectionEnded(
  dateFilter: string,
  sectionEndHour: number,
  currentHour: number,
): boolean {
  return dateFilter === "today" && sectionEndHour <= currentHour;
}

function formatDateLabel(
  dateKey: string,
  todayLabel: string,
  tomorrowLabel: string,
  locale: Locale,
  mockNow?: Date,
): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const d = new Date(year, month - 1, day);
  const now = mockNow ?? new Date();
  const sgt = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const todayStr = `${sgt.getFullYear()}-${String(sgt.getMonth() + 1).padStart(2, "0")}-${String(sgt.getDate()).padStart(2, "0")}`;
  const tomorrow = new Date(sgt);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

  if (dateKey === todayStr) return todayLabel;
  if (dateKey === tomorrowStr) return tomorrowLabel;

  // zh: "周六，6月14日"; en: "Saturday, 14 Jun".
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

function getSGTDateKey(dateStr: string): string {
  return new Date(dateStr)
    .toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })
    .replace(/\//g, "-");
}

/**
 * For multi-day filters, return the SGT date string (YYYY-MM-DD) that marks
 * the start of the visible range. Events whose start_time falls before this
 * boundary should be bucketed under this date, not their actual start date.
 * Returns null when no clamp applies (e.g., today, tomorrow, past).
 */
export function getRangeStartDateKey(dateFilter: string, mockNow?: Date): string | null {
  if (dateFilter !== "weekend" && dateFilter !== "week" && dateFilter !== "next-week") {
    return null;
  }
  const now = mockNow ?? new Date();
  const sgtDateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  const dow = new Date(sgtDateStr + "T12:00:00+08:00").getUTCDay();
  const sod = new Date(sgtDateStr + "T00:00:00+08:00");

  const addDays = (d: Date, n: number) => {
    const c = new Date(d);
    c.setDate(c.getDate() + n);
    return c;
  };
  const toKey = (d: Date) =>
    d.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }).replace(/\//g, "-");

  if (dateFilter === "weekend") {
    if (dow === 0) return toKey(sod); // Sunday: today
    if (dow === 6) return toKey(sod); // Saturday: today
    return toKey(addDays(sod, 6 - dow)); // weekday: this Saturday
  }
  // week / next-week — Mon of (this | next) week, BUT for the current week
  // we clamp to max(today, Monday) so we don't render a "Monday" section on
  // Wed/Thu/Fri (those days are already past). next-week always lives in the
  // future so no clamp is needed.
  const daysSinceMon = (dow - 1 + 7) % 7;
  const thisMon = addDays(sod, -daysSinceMon);
  if (dateFilter === "next-week") return toKey(addDays(thisMon, 7));
  const todayKey = toKey(sod);
  const monKey = toKey(thisMon);
  return todayKey > monKey ? todayKey : monKey;
}

export function TimeSections({
  events,
  dateFilter = "today",
  mockNow,
  rangeStartKey,
  markEnded = false,
}: {
  events: Event[];
  dateFilter?: string;
  mockNow?: Date;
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
  // Every "now" below — the current-hour section cut, Today/Tomorrow labels,
  // the weekend/week clamp — reads the render clock: a prerendered page must
  // bucket identically at hydration and in its HTML (lib/render-clock.tsx).
  const clock = useNow();
  const now = mockNow ?? clock;
  const currentHour = getSingaporeHour(now.toISOString());
  const isMultiDay =
    dateFilter === "weekend" ||
    dateFilter === "week" ||
    dateFilter === "next-week" ||
    dateFilter === "past" ||
    dateFilter === "range";

  const timeSections = useMemo(() => {
    if (isMultiDay) return [];

    const timedEvents = events.filter((e) => !isAllDayEvent(e));

    const showEnded = dateFilter === "today";
    const labelByTimeSection = {
      morning: t("morning"),
      afternoon: t("afternoon"),
      evening: t("evening"),
    } as const;
    const result = TIME_SECTIONS.map((section) => {
      const sectionEvents = timedEvents.filter((e) => {
        const hour = getSingaporeHour(e.start_time);
        return hour >= section.startHour && hour < section.endHour;
      });
      return { ...section, label: labelByTimeSection[section.id], events: sectionEvents };
    }).filter((s) => s.events.length > 0);

    if (showEnded) {
      result.sort((a, b) => {
        const aIsPast = a.endHour <= currentHour;
        const bIsPast = b.endHour <= currentHour;
        if (aIsPast !== bIsPast) return aIsPast ? 1 : -1;
        return a.startHour - b.startHour;
      });
    }

    return result;
  }, [events, currentHour, dateFilter, isMultiDay, t]);

  const dateSections = useMemo(() => {
    if (!isMultiDay) return [];

    const timedEvents = events.filter((e) => !isAllDayEvent(e));
    // Events whose start_time falls before the range start should be shown
    // under the first day of the range (e.g., a multi-week festival starting
    // last Friday should appear under Saturday when on the "weekend" filter).
    // Custom ranges pass their own boundary via the rangeStartKey prop.
    const rangeStart = rangeStartKey ?? getRangeStartDateKey(dateFilter, now);

    const grouped = new Map<string, Event[]>();
    for (const e of timedEvents) {
      const eventKey = getSGTDateKey(e.start_time);
      const key = rangeStart && eventKey < rangeStart ? rangeStart : eventKey;
      const list = grouped.get(key);
      if (list) list.push(e);
      else grouped.set(key, [e]);
    }

    const ascending = dateFilter !== "past";
    return [...grouped.entries()]
      .sort(([a], [b]) => (ascending ? a.localeCompare(b) : b.localeCompare(a)))
      .map(([dateKey, dateEvents]) => {
        const label = formatDateLabel(dateKey, todayLabel, tomorrowLabel, locale, now);
        const isToday = label === todayLabel;
        const isTomorrow = label === tomorrowLabel;
        return {
          id: dateKey,
          label,
          icon: getDayIcon(dateKey, isToday, isTomorrow),
          events: dateEvents,
        };
      });
  }, [events, isMultiDay, dateFilter, now, rangeStartKey, todayLabel, tomorrowLabel, locale]);

  if (isMultiDay) {
    if (dateSections.length === 0) return null;
    return (
      <div className="flex flex-col gap-14">
        {dateSections.map((section, idx) => (
          <CollapsibleSection
            key={section.id}
            icon={section.icon}
            label={section.label}
            events={section.events}
            isPast={false}
            dateFilter={dateFilter}
            priorityCount={idx === 0 ? 2 : 0}
            markEnded={markEnded}
          />
        ))}
      </div>
    );
  }

  if (timeSections.length === 0) return null;

  return (
    <div className="flex flex-col gap-14">
      {timeSections.map((section, idx) => (
        <CollapsibleSection
          key={section.id}
          icon={section.icon}
          label={section.label}
          events={section.events}
          isPast={isSectionEnded(dateFilter, section.endHour, currentHour)}
          dateFilter={dateFilter}
          priorityCount={idx === 0 ? 2 : 0}
          markEnded={markEnded}
        />
      ))}
    </div>
  );
}
