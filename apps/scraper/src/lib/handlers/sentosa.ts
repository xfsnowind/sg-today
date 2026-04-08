/**
 * Sentosa-specific date handling.
 * Parses ISO-like dates from Sentosa API: "2026-04-01T00:00:00" as SGT.
 */

import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Sentosa ISO-like date: "2026-04-01T00:00:00" → treat as SGT (+08:00) */
export function parseSentosaDate(raw: string): string {
  if (!raw) return new Date().toISOString();
  try {
    const d = new Date(`${raw}+08:00`);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch {
    /* ignore */
  }
  return new Date().toISOString();
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
