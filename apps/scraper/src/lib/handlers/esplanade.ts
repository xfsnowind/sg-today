/**
 * Esplanade-specific date handling.
 * Esplanade uses standard "DD Mon YYYY" range format — delegates to shared parseDateRangeString.
 */

import type { ScheduleResult } from "../dates/schedule-parser.js";

export { parseDateRangeString as parseDateString } from "../dates/date-utils.js";

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
