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
import { fromSGTWallClock } from "./sgt-time.js";

export type { ScheduleResult } from "./schedule-parser.js";

type SourceHandler = (rawText: string, context?: Record<string, unknown>) => ScheduleResult | null;

const sourceHandlers: Record<string, () => Promise<{ handle: SourceHandler }>> = {
  sistic: () => import("./handlers/sistic.js"),
  sportshub: () => import("./handlers/sportshub.js"),
  gbtb: () => import("./handlers/gbtb.js"),
  nparks: () => import("./handlers/nparks.js"),
  onepa: () => import("./handlers/onepa.js"),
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
 * Defensive: clamp HH in "HH:MM" to [00, 23] so a malformed parser, rule,
 * or upstream source (e.g. NParks "18:00 PM" → 30:00) can't produce a
 * Postgres-rejected timestamp and kill the whole upsertEvents batch.
 */
function clampHHMM(t: string | null | undefined): string | null {
  if (!t) return null;
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  if (h < 0) h = 0;
  if (h > 23) h = 23;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/**
 * Convert a ScheduleResult to ISO timestamp pair [startISO, endISO].
 * Returns null if the result has no date.
 *
 * Wire format: `YYYY-MM-DDTHH:MM:SS+08:00` — the SGT-offset literal that
 * downstream upserts pass straight through to Postgres timestamptz. The
 * Luxon-backed implementation goes through `fromSGTWallClock` so the
 * "what zone is this string in?" question has exactly one answer (SGT),
 * which is the bug class roadmap I1 set out to eliminate.
 */
export function scheduleToISO(result: ScheduleResult): [string, string | null] | null {
  if (!result.date) return null;

  const safeStart = clampHHMM(result.start);
  const safeEnd = clampHHMM(result.end);

  const startTime = formatSgtIso(result.date, safeStart);

  const endDate = result.endDate ?? result.date;
  const endTime = safeEnd
    ? formatSgtIso(endDate, safeEnd)
    : result.endDate
      ? formatSgtIso(result.endDate, null)
      : null;

  return [startTime, endTime];
}

/**
 * Build `YYYY-MM-DDTHH:MM:SS+08:00` from a SGT calendar date + optional
 * `HH:MM` wall-clock string. A null clock means SGT midnight.
 *
 * Implementation note: we deliberately preserve the SGT-offset literal
 * shape (rather than `Z`-converting), because (a) existing tests assert
 * the exact `+08:00` form, and (b) downstream consumers like SportsHub's
 * `sgtDateComponents` look at the `+08:00` suffix to skip the
 * date-shift-back-by-one path.
 */
function formatSgtIso(dateYmd: string, hhmm: string | null): string {
  const wallClock = hhmm ? `${dateYmd}T${hhmm}` : `${dateYmd}T00:00`;
  return fromSGTWallClock(wallClock).toISO({ suppressMilliseconds: true })!;
}
