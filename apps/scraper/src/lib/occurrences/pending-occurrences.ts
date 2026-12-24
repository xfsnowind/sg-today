import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";
import { sgtDate } from "../dates/sgt-time.js";
import { shouldGenerateOccurrences } from "./occurrence-classifier.js";
import {
  extractTimeFromISO,
  generateOccurrences,
  lastSessionDate,
} from "./occurrence-generator.js";
import { parseOccurrenceText, type OccurrenceTextResult } from "./occurrence-text-parser.js";

/**
 * Marks an event as recurring when `raw_date_text` or its length says so, and attaches the
 * sessions that the text describes. The mark stays when the text describes none:
 * `applyOccurrenceAutoFix` asks for them, and `persistPendingOccurrences` takes the mark off
 * an event that ends up without any.
 */
export function attachPendingOccurrences(event: ScraperEvent): void {
  if (!shouldGenerateOccurrences(event)) return;

  const scheduleText = event.raw_date_text ?? "";
  event.is_recurring = true;
  event.recurrence_pattern = scheduleText;

  const parsed = parseOccurrenceText(scheduleText, scheduleText, event.source);
  const occurrences = parsed && buildPendingOccurrences(event, parsed);
  if (occurrences) event._pendingOccurrences = occurrences;
}

/**
 * The sessions of `parsed`, or null when it has none. Days and times that `parsed` leaves
 * out are the event's own: from its first day to the day its last session starts.
 */
export function buildPendingOccurrences(
  event: Pick<ScraperEvent, "start_time" | "end_time">,
  parsed: OccurrenceTextResult,
): OccurrenceInsert[] | null {
  if (parsed.occurrences) return parsed.occurrences;
  if (!parsed.weekdays) return null;

  const startDate = parsed.startDate ?? sgtDate(event.start_time);
  const endDate =
    parsed.endDate ??
    (event.end_time ? lastSessionDate(event.start_time, event.end_time) : startDate);
  const occurrences = generateOccurrences({
    startDate,
    endDate,
    weekdays: parsed.weekdays,
    startTime: parsed.startTime ?? extractTimeFromISO(event.start_time) ?? undefined,
    endTime: parsed.endTime ?? extractTimeFromISO(event.end_time) ?? undefined,
    slots: parsed.slots,
  });
  return occurrences.length > 0 ? occurrences : null;
}
