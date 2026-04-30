/**
 * Mandai-specific date handling.
 * Parses dateLabels (string or string[]) using a deterministic, TZ-stable parser.
 */

import type { OccurrenceInsert } from "@sg-today/types";
import type { ScheduleResult } from "../schedule-parser.js";

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

export interface MandaiDateResult {
  start_time: string;
  end_time: string | null;
  is_recurring: boolean;
  raw_date_text: string;
  occurrences?: OccurrenceInsert[];
}

/** Build an ISO timestamp at the given SGT (UTC+8) wall-clock. */
function sgtIso(year: number, month: number, day: number, hour = 0, minute = 0): string {
  return new Date(Date.UTC(year, month, day, hour - 8, minute)).toISOString();
}

function parseClockTime(label: string): { h: number; m: number } | null {
  const m = label.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap]m)$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3].toLowerCase();
  if (hour === 12) hour = 0;
  if (meridiem === "pm") hour += 12;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { h: hour, m: minute };
}

function parseSingleDate(label: string): { y: number; m: number; d: number } | null {
  const match = label.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = MONTHS[match[2].toLowerCase()];
  const year = Number(match[3]);
  if (month === undefined || !Number.isFinite(year) || day < 1 || day > 31) return null;
  return { y: year, m: month, d: day };
}

export function parseMandaiDateLabels(
  dateLabels: string | string[] | undefined,
  timeLabels?: string[],
): MandaiDateResult | null {
  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label || typeof label !== "string") return null;
  const trimmed = label.trim();
  if (!trimmed) return null;

  const single = parseSingleDate(trimmed);
  if (single) {
    const time = timeLabels && timeLabels.length > 0 ? parseClockTime(timeLabels[0]) : null;
    return {
      start_time: sgtIso(single.y, single.m, single.d, time?.h ?? 0, time?.m ?? 0),
      end_time: null,
      is_recurring: false,
      raw_date_text: label,
    };
  }
  return null;
}

/** Legacy entry point — kept until Cycle 9 wires the scraper to parseMandaiDateLabels. */
export function parseMandaiDate(_dateLabels: string | string[] | undefined): string {
  return new Date().toISOString();
}

export function handle(
  _rawText: string,
  _context?: Record<string, unknown>,
): ScheduleResult | null {
  return null;
}
