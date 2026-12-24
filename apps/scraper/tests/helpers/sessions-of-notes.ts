import { vi } from "vitest";
import { parseMultiSessionNotes } from "../../src/lib/dates/schedule-parser.js";

/**
 * Every session of a dated text, as "2026-12-27 15:00": the next one seen from noon
 * SGT on `from`, then the next one seen from the day after that, up to the last day
 * of the text. It sets the clock, so the test ends with `vi.useRealTimers()`.
 */
export function sessionsOfNotes(notes: string, from: string, eventDate?: string): string[] {
  const found: string[] = [];
  let day = from;
  while (found.length < 20) {
    vi.setSystemTime(Date.parse(`${day}T12:00:00+08:00`));
    const next = parseMultiSessionNotes(notes, eventDate);
    if (!next?.date || next.date < day) break;
    found.push(`${next.date} ${next.start}`);
    if (next.date === next.endDate) break;
    const after = Date.parse(`${next.date}T12:00:00Z`) + 24 * 60 * 60 * 1000;
    day = new Date(after).toISOString().slice(0, 10);
  }
  return found;
}
