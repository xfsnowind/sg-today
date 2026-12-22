import { isSGTMidnight } from "@sg-today/types";

const TIME_SOURCES = new Set(["sistic", "nlb", "meetup", "eventbrite", "gbtb", "nparks", "onepa"]);

interface ValidateInput {
  start_time: string;
  end_time: string | null;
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
function namedClockTimes(text: string | null): Set<string> {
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
 *   08:00, the date-only shape #183 describes for sportshub.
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

export function validateExtraction(input: ValidateInput): ValidationResult {
  const issues: string[] = [];
  const startMs = new Date(input.start_time).getTime();

  const placeholder = placeholderStart(input);
  if (placeholder) issues.push(placeholder);

  // Inverted end_time (end <= start). An end in the past is not an issue
  // (#277): ended events stay active for the Past archive, and an "expired"
  // check sent every one of them to autofix.
  if (input.end_time && new Date(input.end_time).getTime() <= startMs) {
    issues.push("inverted_end");
  }

  return { valid: issues.length === 0, issues };
}
