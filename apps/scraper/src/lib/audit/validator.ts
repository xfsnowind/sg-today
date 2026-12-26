import { isSGTMidnight } from "@sg-today/types";

const TIME_SOURCES = new Set(["sistic", "nlb", "meetup", "eventbrite", "gbtb", "nparks", "onepa"]);

interface ValidateInput {
  start_time: string;
  end_time: string | null;
  /** When the row was first stored (`events.created_at`; upserts never rewrite it). */
  created_at: string | null;
  source: string;
  raw_date_text: string | null;
}

export interface ValidationResult {
  valid: boolean;
  issues: string[];
}

/**
 * The wall-clock times ("HH:MM", 24h) a raw date text names: "10.00am",
 * "7pm", "19:00", the time part of an ISO string. An ISO offset ("+08:00")
 * is not a time, and a dotted date ("06.05.2026") is not one either.
 */
export function namedClockTimes(text: string | null): Set<string> {
  const times = new Set<string>();
  if (!text) return times;
  const bare = text.replace(/(\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:Z|[+-]\d{2}:?\d{2})/g, "$1");
  const hhmm = (h: number, m: string) => `${String(h).padStart(2, "0")}:${m}`;
  for (const [, h, m, ap] of bare.matchAll(
    /(?<![\d.:])(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b/gi,
  )) {
    times.add(hhmm((Number(h) % 12) + (ap.toLowerCase() === "p" ? 12 : 0), m ?? "00"));
  }
  for (const [, h, m] of bare.matchAll(/(?<![\d.:])(\d{1,2}):(\d{2})(?![\d.]|\s*[ap]\.?m\b)/gi)) {
    times.add(hhmm(Number(h), m));
  }
  return times;
}

/**
 * A TIME_SOURCES start at a placeholder hour whose raw text says otherwise.
 * - SGT midnight is the date-only shape. It is a lost time only when the
 *   text names a time but not 00:00, and the end is not a date-only bound: a
 *   gbtb window "29 Aug - 30 Aug, 10.00am - 5.00pm" is stored
 *   midnight-to-midnight on purpose.
 * - UTC midnight is 08:00 SGT. It is a placeholder unless the text names
 *   08:00: sportshub stored a date-only day so until #183.
 */
function placeholderStart(input: ValidateInput): string | null {
  if (!TIME_SOURCES.has(input.source)) return null;
  const named = namedClockTimes(input.raw_date_text);
  if (isSGTMidnight(input.start_time)) {
    const lostTime = named.size > 0 && !named.has("00:00");
    return lostTime && !isSGTMidnight(input.end_time) ? "midnight_sgt" : null;
  }
  const start = new Date(input.start_time);
  if (start.getUTCHours() === 0 && start.getUTCMinutes() === 0 && !named.has("08:00")) {
    return "midnight_utc";
  }
  return null;
}

/**
 * Slack for a row stored on the day it happens. A row with no end is judged
 * by its start, and an all-day start is SGT midnight: any store later that
 * same SGT day is under 24h after it. A year-less date pushed into the past
 * ("Sat 15 Jan" scraped in December, stored in the current year) lands months
 * before the store, far past this.
 */
const STORED_SAME_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The row was already over when it was first stored: its year-less date was
 * read into a past year (what 7d4facd0's "expired" check was for). An event
 * that ended after it was stored is not this, and is not an issue (#277).
 */
function endedBeforeStored(input: ValidateInput): boolean {
  if (!input.created_at) return false;
  const lastMs = new Date(input.end_time ?? input.start_time).getTime();
  return lastMs < new Date(input.created_at).getTime() - STORED_SAME_DAY_MS;
}

export function validateExtraction(input: ValidateInput): ValidationResult {
  const issues: string[] = [];
  const startMs = new Date(input.start_time).getTime();

  const placeholder = placeholderStart(input);
  if (placeholder) issues.push(placeholder);

  // Inverted end_time (end <= start). An end in the past is not an issue
  // (#277): ended events stay active for the Past archive, and an "expired"
  // check sent every one of them to autofix. A row already past when it was
  // stored is (endedBeforeStored).
  if (input.end_time && new Date(input.end_time).getTime() <= startMs) {
    issues.push("inverted_end");
  }
  if (endedBeforeStored(input)) issues.push("ended_before_stored");

  return { valid: issues.length === 0, issues };
}
