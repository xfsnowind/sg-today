/**
 * The weekly publish timetable.
 *
 * Owner's slots (2026-08-26), all Asia/Singapore:
 *
 *   week-preview        Monday    08:00
 *   tech                Tuesday   08:00
 *   family              Wednesday 08:00
 *   live-music          Thursday  08:00
 *   weekend-essentials  Friday    17:30
 *   next-week           Sunday    17:30
 *
 * WHY THIS IS CODE AND NOT A NOTE IN THE SKILL. The worker takes `publishAt` as
 * epoch MILLISECONDS in UTC, and converting "Friday 17:30 SGT" by hand is the
 * kind of arithmetic that fails quietly: an hour off still schedules fine and
 * simply posts at the wrong time, with nothing to catch it. Deriving the
 * timestamp from the theme also means the weekday is checked, so Wednesday's
 * reel cannot be scheduled onto a Thursday.
 *
 * Singapore has no daylight saving and has been fixed at UTC+8 since 1982, so a
 * constant offset is correct. That assumption is stated rather than buried: if
 * SGT ever gained DST this file would need a real timezone library.
 */

const SGT_OFFSET_HOURS = 8;

export interface Slot {
  /** 0 = Sunday … 6 = Saturday, matching Date.getUTCDay(). */
  weekday: number;
  hour: number;
  minute: number;
}

export const THEME_SLOTS: Record<string, Slot> = {
  "week-preview": { weekday: 1, hour: 8, minute: 0 },
  tech: { weekday: 2, hour: 8, minute: 0 },
  family: { weekday: 3, hour: 8, minute: 0 },
  "live-music": { weekday: 4, hour: 8, minute: 0 },
  "weekend-essentials": { weekday: 5, hour: 17, minute: 30 },
  "next-week": { weekday: 0, hour: 17, minute: 30 },
};

/** The slot for a theme, or null if the theme has no scheduled slot. */
export function slotFor(theme: string): Slot | null {
  return THEME_SLOTS[theme] ?? null;
}

/**
 * Epoch ms for a theme's slot on `dateIso` (YYYY-MM-DD, the SGT calendar date).
 *
 * Returns null when the theme is unknown, the date is malformed, or the date's
 * weekday does not match the theme's slot. The weekday check is deliberate: the
 * weekly batch names its output directories by publish date, so passing the
 * wrong one is a realistic mistake and silently shifting the post by a day is
 * worse than refusing.
 */
export function publishAtFor(theme: string, dateIso: string): number | null {
  const slot = slotFor(theme);
  if (!slot) return null;

  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];

  // Build the instant by subtracting the SGT offset from the wall-clock time.
  const utcMs = Date.UTC(year, month - 1, day, slot.hour - SGT_OFFSET_HOURS, slot.minute, 0, 0);
  if (Number.isNaN(utcMs)) return null;

  // Reject dates that don't exist (2026-13-40 rolls over into a valid instant
  // via Date.UTC, so compare the components back).
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  // The weekday is the SGT one: use the calendar date as given, not the UTC
  // instant, which can fall on the previous day for morning slots.
  if (check.getUTCDay() !== slot.weekday) return null;

  return utcMs;
}
