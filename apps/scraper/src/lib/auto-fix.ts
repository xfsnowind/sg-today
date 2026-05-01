import { callDeepSeek } from "./deepseek.js";
import { saveRule } from "./rule-engine.js";
import type { DeepSeekResponse } from "@sg-today/types";

const CONFIDENCE_THRESHOLD = 80;

export interface AutoFixResult {
  resolved: boolean;
  ruleSaved: boolean;
  ruleSaveError: string | null;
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
      ruleSaveError: null,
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

    // Save rule only if reusable. saveRule now throws on DB error so we
    // capture the message but still report the event as resolved — the
    // event-level fix is independent of whether we learned a rule from it.
    let ruleSaved = false;
    let ruleSaveError: string | null = null;
    if (is_reusable && rule) {
      try {
        await saveRule(source, rule);
        ruleSaved = true;
      } catch (err) {
        ruleSaveError = err instanceof Error ? err.message : String(err);
        console.error(`[autofix] saveRule failed for ${source}:`, ruleSaveError);
      }
    }

    return {
      resolved: true,
      ruleSaved,
      ruleSaveError,
      startTime,
      endTime,
      deepseekResponse: response,
    };
  }

  return {
    resolved: false,
    ruleSaved: false,
    ruleSaveError: null,
    startTime: null,
    endTime: null,
    deepseekResponse: response,
  };
}
