const TIME_SOURCES = new Set([
  "sistic",
  "nlb",
  "meetup",
  "eventbrite",
  "gbtb",
  "nparks",
  "onepa",
  "zouk",
]);

interface ValidateInput {
  start_time: string;
  end_time: string | null;
  source: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: string[];
}

export function validateExtraction(input: ValidateInput): ValidationResult {
  const issues: string[] = [];
  const startMs = new Date(input.start_time).getTime();
  const startDate = new Date(input.start_time);
  const nowMs = Date.now();

  // Midnight UTC from sources that should have specific times
  if (TIME_SOURCES.has(input.source)) {
    if (startDate.getUTCHours() === 0 && startDate.getUTCMinutes() === 0) {
      issues.push("midnight_utc");
    }
  }

  // Inverted end_time (end <= start)
  if (input.end_time) {
    const endMs = new Date(input.end_time).getTime();
    if (endMs <= startMs) {
      issues.push("inverted_end");
    }
    if (endMs < nowMs) {
      issues.push("expired");
    }
  }

  return { valid: issues.length === 0, issues };
}
