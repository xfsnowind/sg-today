import { sgtParts, startOfSgtDay } from "@sg-today/types";
import { isCategoryParam, type CategoryParam, type DateParam } from "@/lib/ssg-constants";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CellRow {
  category: string[] | null;
  start_time: string | null;
  updated_at: string | null;
}

/** The newest `updated_at` behind each /events page that has an event of its own. */
export interface CellDates {
  byDate: Map<DateParam, Date>;
  /** Keyed `{date}/{category}`. */
  byCell: Map<string, Date>;
}

// Buckets event start_time into the same date keys that
// `app/events/[date]/page.tsx` queries against. Avoids importing the full
// supabase-client filter graph here (the sitemap runs in the edge runtime
// during build + ISR, so we want the smallest possible dependency surface).
function dateKeyForStart(start: Date, now: Date): DateParam | null {
  const todayStart = startOfSgtDay(now).getTime();
  const tomorrowStart = todayStart + DAY_MS;
  const dayOfWeek = sgtParts(todayStart).weekday; // 0=Sun,6=Sat
  // Saturday or Sunday window starts: this Saturday 00:00 SGT.
  const daysUntilSat = (6 - dayOfWeek + 7) % 7;
  const weekendStart = todayStart + daysUntilSat * DAY_MS;
  const weekendEnd = weekendStart + 2 * DAY_MS; // Sat + Sun
  const weekEnd = todayStart + 7 * DAY_MS;
  const nextWeekStart = weekEnd;
  const nextWeekEnd = nextWeekStart + 7 * DAY_MS;
  const t = start.getTime();
  if (t >= todayStart && t < tomorrowStart) return "today";
  if (t >= tomorrowStart && t < tomorrowStart + DAY_MS) return "tomorrow";
  if (t >= weekendStart && t < weekendEnd) return "weekend";
  if (t >= todayStart && t < weekEnd) return "week";
  if (t >= nextWeekStart && t < nextWeekEnd) return "next-week";
  return null;
}

/** The one category a row dates: its first known one. */
function categoryKey(categories: string[] | null): CategoryParam {
  return categories?.find(isCategoryParam) ?? "others";
}

/**
 * The starts `bucketLastModified` can place: today 00:00 SGT to the end of
 * next-week, `end` excluded.
 */
export function bucketWindow(now: Date): { start: Date; end: Date } {
  const start = startOfSgtDay(now);
  return { start, end: new Date(start.getTime() + 14 * DAY_MS) };
}

function keepNewest<K>(dates: Map<K, Date>, key: K, updated: number) {
  if (updated > (dates.get(key)?.getTime() ?? 0)) dates.set(key, new Date(updated));
}

/** Date each page by the newest of its events. A row without usable dates dates nothing. */
export function bucketLastModified(rows: CellRow[], now: Date): CellDates {
  const byDate: CellDates["byDate"] = new Map();
  const byCell: CellDates["byCell"] = new Map();
  for (const row of rows) {
    const updated = Date.parse(row.updated_at ?? "");
    const start = new Date(row.start_time ?? "");
    if (Number.isNaN(updated) || Number.isNaN(start.getTime())) continue;
    const date = dateKeyForStart(start, now);
    if (!date) continue;
    keepNewest(byDate, date, updated);
    keepNewest(byCell, `${date}/${categoryKey(row.category)}`, updated);
  }
  return { byDate, byCell };
}
