/**
 * Zouk-specific date handling.
 * Extracts dates from EVE URL IDs (last 8 digits → YYYYMMDD).
 */

import type { ScheduleResult } from "../schedule-parser.js";

/** Extract date from Zouk EVE URL: last 8 digits → YYYYMMDD */
export function parseDateFromEveId(url: string): string | null {
  const m = url.match(/EVE\d+?(\d{8})(?:\/|$)/);
  if (!m) {
    const m2 = url.match(/\/EVE(\d+)/);
    if (!m2) return null;
    const digits = m2[1];
    if (digits.length >= 8) {
      const datePart = digits.slice(-8);
      return `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`;
    }
    return null;
  }
  return `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`;
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
