import { useMemo } from "react";
import type { useTranslations } from "next-intl";
import type { IsoDay } from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import type { DateRange } from "@/lib/date-range";
import { localeToBCP47 } from "@/lib/format-date";
import {
  addMonths,
  buildMonthGrid,
  dayCell,
  dayToDate,
  firstOfMonth,
  monthOf,
  type DayCell,
  type RangeBounds,
} from "@/lib/range-calendar";

const MONTH_BUTTON =
  "flex h-7 w-7 items-center justify-center rounded-full text-base text-[var(--color-text-secondary)] hover:bg-[var(--color-orange)]/10 hover:text-[var(--color-orange)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors";

/** One month of days: tap the start, tap the end. Days outside `bounds` are disabled. */
export function RangeCalendar({
  viewMonth,
  onViewMonth,
  draft,
  hovered,
  onHover,
  onDay,
  bounds,
  today,
  t,
  locale,
}: {
  viewMonth: string;
  onViewMonth: (month: string) => void;
  draft: DateRange;
  hovered: IsoDay | null;
  onHover: (day: IsoDay | null) => void;
  onDay: (day: IsoDay) => void;
  bounds: RangeBounds;
  today: IsoDay;
  t: ReturnType<typeof useTranslations<"dateRange">>;
  locale: Locale;
}) {
  const { fullDate, monthAndYear, weekdays } = useMemo(() => calendarFormats(locale), [locale]);
  return (
    <div className="px-4 pt-3 select-none">
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label={t("prevMonth")}
          disabled={viewMonth <= monthOf(bounds.min)}
          onClick={() => onViewMonth(addMonths(viewMonth, -1))}
          className={MONTH_BUTTON}
        >
          ‹
        </button>
        <span className="text-sm font-bold font-[family-name:var(--font-display)] text-[var(--color-text-primary)]">
          {monthAndYear.format(firstOfMonth(viewMonth))}
        </span>
        <button
          type="button"
          aria-label={t("nextMonth")}
          disabled={!!bounds.max && viewMonth >= monthOf(bounds.max)}
          onClick={() => onViewMonth(addMonths(viewMonth, 1))}
          className={MONTH_BUTTON}
        >
          ›
        </button>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
        {weekdays.map((initial, i) => (
          <span key={i}>{initial}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-y-1">
        {buildMonthGrid(viewMonth).map((day, i) => {
          if (!day) return <div key={`pad-${i}`} />;
          const cell = dayCell(day, draft, hovered, bounds, today);
          return (
            <div key={day} className={bandClass(cell)}>
              <button
                type="button"
                data-day-cell=""
                aria-label={fullDate.format(dayToDate(day))}
                aria-pressed={cell.endpoint}
                disabled={cell.disabled}
                onClick={() => onDay(day)}
                onMouseEnter={() => onHover(day)}
                onMouseLeave={() => onHover(null)}
                className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm transition-colors ${dayClass(cell)}`}
              >
                {Number(day.slice(8))}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function bandClass({ inBand, bandStart, bandEnd }: DayCell): string {
  if (!inBand) return "";
  return `bg-[var(--color-orange)]/10 ${bandStart ? "rounded-l-full" : ""} ${bandEnd ? "rounded-r-full" : ""}`;
}

function dayClass({ endpoint, disabled, today }: DayCell): string {
  if (endpoint) {
    return "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] font-semibold text-white shadow-md shadow-[var(--color-orange)]/25";
  }
  if (disabled) return "text-[var(--color-text-muted)]/40 cursor-not-allowed";
  const ring = today ? "font-semibold ring-1 ring-inset ring-[var(--color-orange)]/40" : "";
  return `text-[var(--color-text-primary)] hover:bg-[var(--color-orange)]/15 ${ring}`;
}

/**
 * The days are UTC midnights, so all three format in UTC. In the browser's own
 * zone a visitor west of UTC got a June title over July and every day read out
 * one early (review F2).
 */
function calendarFormats(locale: Locale) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(localeToBCP47(locale), { ...options, timeZone: "UTC" });
  const weekday = format({ weekday: "narrow" });
  return {
    fullDate: format({ day: "numeric", month: "long", year: "numeric" }),
    monthAndYear: format({ month: "long", year: "numeric" }),
    // 6 April 2026 is a Monday.
    weekdays: Array.from({ length: 7 }, (_, i) =>
      weekday.format(new Date(Date.UTC(2026, 3, 6 + i))),
    ),
  };
}
