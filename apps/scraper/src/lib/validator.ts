import { isSGTMidnight } from "@sg-today/types";

const TIME_SOURCES = new Set(["sistic", "nlb", "meetup", "eventbrite", "gbtb", "nparks", "onepa"]);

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
  const nowMs = Date.now();

  // SGT midnight (the "no time of day" placeholder) from sources that should have specific times
  if (TIME_SOURCES.has(input.source) && isSGTMidnight(input.start_time)) {
    issues.push("midnight_sgt");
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
