/**
 * Visit Singapore (STB) specific date handling.
 * Parses MM-DD-YYYY format from VisitSingapore API.
 */

import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Visit Singapore date format: "MM-DD-YYYY" */
export function parseDate(raw: string): string | null {
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, mm, dd, yyyy] = match;
  const date = new Date(Date.UTC(parseInt(yyyy, 10), parseInt(mm, 10) - 1, parseInt(dd, 10)));
  return isNaN(date.getTime()) ? null : date.toISOString();
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
