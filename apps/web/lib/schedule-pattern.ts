import type { SchedulePattern, SchedulePatternByDay } from "@sg-today/types";
import { localeToBCP47 } from "./format-date";

/**
 * I4 — render the structured `schedule_pattern` column as a human-readable
 * cadence badge ("Every Tue & Thu, 7-9 PM"). Returns `null` when the
 * pattern carries no useful signal, so callers can fall back to the
 * existing inference path (formatTime / time-line).
 */

/** Two-letter byDay codes → JS Date weekday numbers (0=Sun..6=Sat). */
const BY_DAY_TO_WEEKDAY: Record<SchedulePatternByDay, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

/** Translation function shape we expect from next-intl's `useTranslations`. */
type TFn = (key: string, values?: Record<string, string | number>) => string;

/** Locale-aware weekday short name (Mon/Tue/...; 周一/周二/...). */
function weekdayShort(day: SchedulePatternByDay, locale: "en" | "zh"): string {
  const idx = BY_DAY_TO_WEEKDAY[day];
  // Use a fixed reference date — 2026-01-04 was a Sunday in SGT — to pull
  // a locale-formatted weekday short string. Avoids hardcoded i18n maps.
  const ref = new Date(Date.UTC(2026, 0, 4 + idx, 4, 0, 0));
  const tag = localeToBCP47(locale);
  return ref.toLocaleDateString(tag, { weekday: "short", timeZone: "Asia/Singapore" });
}

/**
 * Whether the pattern leaves the time to each row: fixed days, but no one time
 * for all their sessions ("Sat 8pm, Sun 3pm", two sessions a day).
 */
export function timesAreOnRows(pattern: SchedulePattern | null | undefined): boolean {
  return !!pattern?.byDay?.length && !pattern.startTime;
}

/** Convert "HH:MM" to a locale-aware short time string ("7 PM", "19:00"). */
function fmtTime(hhmm: string, locale: "en" | "zh"): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const h = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  if (Number.isNaN(h) || Number.isNaN(mins)) return hhmm;
  // Build a reference Date at SGT (UTC+8) for locale time formatting.
  const ref = new Date(Date.UTC(2026, 0, 4, h - 8, mins, 0));
  const tag = localeToBCP47(locale);
  return ref.toLocaleTimeString(tag, {
    hour: "numeric",
    minute: mins === 0 ? undefined : "2-digit",
    hour12: locale !== "zh",
    timeZone: "Asia/Singapore",
  });
}

/**
 * Format a SchedulePattern as a cadence string. Returns null when the
 * pattern is empty / unusable (no byDay and no daily flag).
 *
 * Examples (en):
 *   - Every Tue  ·  7 PM – 9 PM
 *   - Every Tue & Thu  ·  4 PM – 6 PM
 *   - Daily  ·  10 AM – 6 PM
 *   - Monthly · 1st Fri · 7 PM
 */
export function formatSchedulePattern(
  pattern: SchedulePattern | null | undefined,
  locale: "en" | "zh",
  t: TFn,
): string | null {
  if (!pattern) return null;

  const timeParts: string[] = [];
  if (pattern.startTime) {
    if (pattern.endTime && pattern.endTime !== pattern.startTime) {
      timeParts.push(`${fmtTime(pattern.startTime, locale)} – ${fmtTime(pattern.endTime, locale)}`);
    } else {
      timeParts.push(fmtTime(pattern.startTime, locale));
    }
  }

  if (pattern.repeatFrequency === "P1D" && !pattern.byDay?.length) {
    const head = t("schedulePattern.daily");
    return timeParts.length > 0 ? `${head} · ${timeParts.join(" ")}` : head;
  }

  const byDay = pattern.byDay ?? [];
  if (byDay.length === 0) return timeParts.length > 0 ? timeParts.join(" ") : null;

  const days = byDay.map((d) => weekdayShort(d, locale));
  const dayList =
    days.length === 1
      ? days[0]
      : days.length === 2
        ? days.join(locale === "zh" ? "、" : " & ")
        : days.slice(0, -1).join(", ") + (locale === "zh" ? "、" : " & ") + days[days.length - 1];

  let head: string;
  if (pattern.repeatFrequency === "P1W") head = t("schedulePattern.weekly", { days: dayList });
  else if (pattern.repeatFrequency === "P2W")
    head = t("schedulePattern.fortnightly", { days: dayList });
  else if (pattern.repeatFrequency === "P1M")
    head = t("schedulePattern.monthly", { days: dayList });
  else head = dayList;

  return timeParts.length > 0 ? `${head} · ${timeParts.join(" ")}` : head;
}
