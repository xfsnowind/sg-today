/**
 * Esplanade-specific date handling.
 * Esplanade uses standard "DD Mon YYYY" range format — delegates to shared parseDateRangeString.
 */

import type { ScheduleResult } from "../schedule-parser.js";

export { parseDateRangeString as parseDateString } from "../date-utils.js";

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
