/**
 * Date/Time Handler Orchestrator
 *
 * Single entry point for all date/time extraction. Calls layers in priority order:
 * 1. DB rules (rule-engine.ts)
 * 2. Shared parsers (schedule-parser.ts)
 * 3. Source-specific handler (handlers/{source}.ts)
 * 4. Returns null → triggers DeepSeek auto-fix post-scrape
 */

import { loadRules, tryRules } from "./rule-engine.js";
import { parseMultiSessionNotes, type ScheduleResult } from "./schedule-parser.js";
import { parseISODateTime } from "./date-utils.js";

export type { ScheduleResult } from "./schedule-parser.js";

type SourceHandler = (rawText: string, context?: Record<string, unknown>) => ScheduleResult | null;

const sourceHandlers: Record<string, () => Promise<{ handle: SourceHandler }>> = {
  sistic: () => import("./handlers/sistic.js"),
  sportshub: () => import("./handlers/sportshub.js"),
  gbtb: () => import("./handlers/gbtb.js"),
  nparks: () => import("./handlers/nparks.js"),
  onepa: () => import("./handlers/onepa.js"),
  zouk: () => import("./handlers/zouk.js"),
  mandai: () => import("./handlers/mandai.js"),
  sentosa: () => import("./handlers/sentosa.js"),
  esplanade: () => import("./handlers/esplanade.js"),
  "national-gallery": () => import("./handlers/natgallery.js"),
  stb: () => import("./handlers/stb.js"),
};

/** Register a lazy-loaded source-specific handler */
export function registerHandler(
  source: string,
  loader: () => Promise<{ handle: SourceHandler }>,
): void {
  sourceHandlers[source] = loader;
}

/**
 * Extract date/time from raw text using the handler chain.
 *
 * @param rawText - The raw date/time text from the source
 * @param source - Source identifier (e.g., "sistic", "gbtb")
 * @param context - Optional context (e.g., { eventDate: "..." } for year inference)
 * @returns ScheduleResult or null if no layer could parse the text
 */
export async function extractDateTime(
  rawText: string,
  source: string,
  context?: Record<string, unknown>,
): Promise<ScheduleResult | null> {
  if (!rawText || rawText.trim().length < 3) return null;

  // Layer 0: ISO datetime format (YYYY-MM-DDTHH:MM or YYYY-MM-DD HH:MM)
  const isoResult = parseISODateTime(rawText);
  if (isoResult) return isoResult;

  // Layer 1: DB rules (highest priority)
  try {
    const rules = await loadRules(source);
    const ruleResult = tryRules(rules, rawText);
    if (ruleResult) return ruleResult;
  } catch {
    // DB unavailable (e.g. tests) — skip rules
  }

  // Layer 2: Shared parsers (recurring, multi-session, grouped dates)
  // Skip if raw text has an explicit calendar date — let the source handler own it.
  const hasExplicitDate =
    /\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/.test(rawText) || // "16 May 2026"
    /\d{4}-\d{2}-\d{2}/.test(rawText); // "2026-05-16"
  if (!hasExplicitDate) {
    const eventDate = context?.eventDate as string | undefined;
    const sharedResult = parseMultiSessionNotes(rawText, eventDate);
    if (sharedResult?.date) return sharedResult;
  }

  // Layer 3: Source-specific handler
  const handlerLoader = sourceHandlers[source];
  if (handlerLoader) {
    try {
      const { handle } = await handlerLoader();
      const handlerResult = handle(rawText, context);
      if (handlerResult) return handlerResult;
    } catch {
      // Handler failed — continue to fallback
    }
  }

  // Layer 3.5: Shared parsers for explicit-date text that source handler couldn't parse
  if (hasExplicitDate) {
    const eventDate = context?.eventDate as string | undefined;
    const sharedResult = parseMultiSessionNotes(rawText, eventDate);
    if (sharedResult?.date) return sharedResult;
  }

  // Layer 4: No match — caller should trigger DeepSeek auto-fix
  return null;
}

/**
 * Convert a ScheduleResult to ISO timestamp pair [startISO, endISO].
 * Returns null if the result has no date.
 */
export function scheduleToISO(result: ScheduleResult): [string, string | null] | null {
  if (!result.date) return null;

  const startTime = result.start
    ? `${result.date}T${result.start}:00+08:00`
    : `${result.date}T00:00:00+08:00`;

  const endDate = result.endDate ?? result.date;
  const endTime = result.end
    ? `${endDate}T${result.end}:00+08:00`
    : result.endDate
      ? `${result.endDate}T00:00:00+08:00`
      : null;

  return [startTime, endTime];
}
