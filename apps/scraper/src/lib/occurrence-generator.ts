import type { OccurrenceInsert } from "@sg-today/types";

export interface ExplicitDate {
  date: string;
  start: string;
  end?: string;
}

export interface OccurrenceInput {
  startDate: string;
  endDate: string;
  weekdays?: number[];
  nthWeekday?: { n: number[]; weekday: number };
  excludeDates?: string[];
  startTime?: string;
  endTime?: string;
  timeOverrides?: Record<string, { start: string; end: string }>;
  explicitDates?: ExplicitDate[];
}

function toDateStr(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function getNthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  n: number,
): Date | null {
  if (n === -1) {
    const lastDay = new Date(Date.UTC(year, month + 1, 0));
    for (let d = lastDay.getUTCDate(); d >= 1; d--) {
      const dt = new Date(Date.UTC(year, month, d));
      if (dt.getUTCDay() === weekday) return dt;
    }
    return null;
  }
  let count = 0;
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, month, d));
    if (dt.getUTCMonth() !== month) break;
    if (dt.getUTCDay() === weekday) {
      count++;
      if (count === n) return dt;
    }
  }
  return null;
}

export function generateOccurrences(input: OccurrenceInput): OccurrenceInsert[] {
  const { startDate, endDate, excludeDates, startTime, endTime, timeOverrides, explicitDates } =
    input;
  const excludeSet = new Set(excludeDates ?? []);
  const results: OccurrenceInsert[] = [];
  let isFirst = true;

  if (explicitDates && explicitDates.length > 0) {
    for (const ed of explicitDates) {
      if (excludeSet.has(ed.date)) continue;
      results.push({ date: ed.date, start_time: ed.start, end_time: ed.end ?? null });
    }
    return results;
  }

  const start = new Date(startDate + "T00:00:00Z");
  const end = new Date(endDate + "T00:00:00Z");

  if (input.nthWeekday) {
    const { n: nths, weekday } = input.nthWeekday;
    let current = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const endMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));
    while (current <= endMonth) {
      const year = current.getUTCFullYear();
      const month = current.getUTCMonth();
      for (const nth of nths) {
        const date = getNthWeekdayOfMonth(year, month, weekday, nth);
        if (date && date >= start && date <= end) {
          const dateStr = toDateStr(date);
          if (!excludeSet.has(dateStr)) {
            const override = timeOverrides?.[dateStr];
            results.push({
              date: dateStr,
              start_time: override ? override.start : isFirst ? (startTime ?? null) : null,
              end_time: override ? override.end : isFirst ? (endTime ?? null) : null,
            });
            isFirst = false;
          }
        }
      }
      current = new Date(Date.UTC(year, month + 1, 1));
    }
    return results;
  }

  const weekdays = input.weekdays;
  if (!weekdays || weekdays.length === 0) return results;
  const weekdaySet = new Set(weekdays);
  const cursor = new Date(start);
  while (cursor <= end) {
    if (weekdaySet.has(cursor.getUTCDay())) {
      const dateStr = toDateStr(cursor);
      if (!excludeSet.has(dateStr)) {
        const override = timeOverrides?.[dateStr];
        results.push({
          date: dateStr,
          start_time: override ? override.start : isFirst ? (startTime ?? null) : null,
          end_time: override ? override.end : isFirst ? (endTime ?? null) : null,
        });
        isFirst = false;
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return results;
}
