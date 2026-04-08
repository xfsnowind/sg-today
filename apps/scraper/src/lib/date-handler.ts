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

  // Layer 1: DB rules (highest priority)
  const rules = await loadRules(source);
  const ruleResult = tryRules(rules, rawText);
  if (ruleResult) return ruleResult;

  // Layer 2: Shared parsers (recurring, multi-session, grouped dates)
  const eventDate = context?.eventDate as string | undefined;
  const sharedResult = parseMultiSessionNotes(rawText, eventDate);
  if (sharedResult) return sharedResult;

  // Layer 3: Source-specific handler
  const handlerLoader = sourceHandlers[source];
  if (handlerLoader) {
    try {
      const { handle } = await handlerLoader();
      const handlerResult = handle(rawText, context);
      if (handlerResult) return handlerResult;
    } catch {
      // Handler failed — continue to null
    }
  }

  // Layer 4: No match — caller should trigger DeepSeek auto-fix
  return null;
}
