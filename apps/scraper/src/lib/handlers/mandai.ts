/**
 * Mandai-specific date handling.
 * Parses dateLabels (string or string[]) using native Date() as fallback.
 */

import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Mandai dateLabels which can be string or string[]. Uses native Date() as fallback. */
export function parseMandaiDate(dateLabels: string | string[] | undefined): string {
  if (!dateLabels) return new Date().toISOString();
  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label) return new Date().toISOString();

  try {
    const d = new Date(label);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch {
    /* ignore */
  }

  const dateMatch = label.match(/(\d{1,2}\s+\w+\s+\d{4})/);
  if (dateMatch) {
    try {
      const d = new Date(dateMatch[1]);
      if (!isNaN(d.getTime())) return d.toISOString();
    } catch {
      /* ignore */
    }
  }

  return new Date().toISOString();
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
