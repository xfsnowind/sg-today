import { callDeepSeek } from "./deepseek.js";
import { saveRule } from "./rule-engine.js";
import type { DeepSeekResponse } from "@sg-today/types";

const CONFIDENCE_THRESHOLD = 80;

export interface AutoFixResult {
  resolved: boolean;
  ruleSaved: boolean;
  startTime: string | null;
  endTime: string | null;
  deepseekResponse: DeepSeekResponse | null;
}

export async function processAutoFix(source: string, rawText: string): Promise<AutoFixResult> {
  const response = await callDeepSeek(source, rawText);

  if (!response) {
    return {
      resolved: false,
      ruleSaved: false,
      startTime: null,
      endTime: null,
      deepseekResponse: null,
    };
  }

  const { extracted, is_reusable, confidence, rule } = response;

  if (confidence >= CONFIDENCE_THRESHOLD && extracted.start_date) {
    // Build ISO timestamps
    const startTime = extracted.start_time
      ? `${extracted.start_date}T${extracted.start_time}:00+08:00`
      : `${extracted.start_date}T00:00:00+08:00`;

    const endTime =
      extracted.end_date && extracted.end_time
        ? `${extracted.end_date}T${extracted.end_time}:00+08:00`
        : extracted.end_date
          ? `${extracted.end_date}T00:00:00+08:00`
          : null;

    // Save rule only if reusable
    let ruleSaved = false;
    if (is_reusable && rule) {
      await saveRule(source, rule);
      ruleSaved = true;
    }

    return { resolved: true, ruleSaved, startTime, endTime, deepseekResponse: response };
  }

  return {
    resolved: false,
    ruleSaved: false,
    startTime: null,
    endTime: null,
    deepseekResponse: response,
  };
}
