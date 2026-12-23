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
import { sessionEndDay } from "./occurrence-generator.js";
import { fromSGTWallClock } from "./sgt-time.js";
import { recordStructureWarning } from "./structure-warnings.js";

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

/** Loaders whose module import failed: reported once and not retried for the rest of the run. */
const failedLoaders = new WeakSet<() => Promise<{ handle: SourceHandler }>>();

/**
 * The source's handler, or null when it has none or its module failed to load.
 * A failed import is a code or deploy break that hits every text of the source,
 * so it is reported once, under its own selector.
 */
async function loadHandler(source: string): Promise<SourceHandler | null> {
  const loader = sourceHandlers[source];
  if (!loader || failedLoaders.has(loader)) return null;
  try {
    return (await loader()).handle;
  } catch (err) {
    failedLoaders.add(loader);
    const message = errorMessage(err);
    console.error(`[date-handler] ${source} date handler module failed to load: ${message}`);
    recordStructureWarning({
      source,
      selector: `${source} date handler module import (extractDateTime layer 3)`,
      detail:
        "the date handler module failed to load — every date text of this source skipped it " +
        "this run and fell through to the shared parsers and the DeepSeek backstop",
      sample: message,
    });
    return null;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Extract date/time from raw text using the handler chain. Returns null when no
 * layer could parse it. `context` carries optional hints, e.g.
 * `{ eventDate }` for year inference.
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
    // Skip the rules for this text. A failed read, returned or thrown, is
    // already logged and reported by `loadRules` (#134).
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

  // Layer 3: Source-specific handler. A failure is reported (#292) and the text
  // carries on down the chain, as it did before: the event stays dated, by
  // Layer 3.5 or the caller's DeepSeek backstop, whose answers are cached.
  const handle = await loadHandler(source);
  if (handle) {
    try {
      const handlerResult = handle(rawText, context);
      if (handlerResult) return handlerResult;
    } catch (err) {
      const message = errorMessage(err);
      console.error(`[date-handler] ${source} date handler threw (continuing): ${message}`);
      recordStructureWarning({
        source,
        selector: `${source} date handler (extractDateTime layer 3)`,
        detail:
          "the date handler threw — its texts fell through to the shared parsers and the " +
          "DeepSeek backstop",
        sample: `${message} — on: ${rawText.slice(0, 120)}`,
      });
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
 * Convert a ScheduleResult to [startISO, endISO], or null when it has no date.
 *
 * Wire format `YYYY-MM-DDTHH:MM:SS+08:00` — the SGT-offset literal that upserts
 * pass straight through to Postgres timestamptz. Goes through
 * `fromSGTWallClock` so "what zone is this string in?" has exactly one answer
 * (SGT) — the bug class roadmap I1 set out to eliminate.
 */
export function scheduleToISO(result: ScheduleResult): [string, string | null] | null {
  if (!result.date) return null;

  const safeStart = clampHHMM(result.start);
  const safeEnd = clampHHMM(result.end);

  const startTime = formatSgtIso(result.date, safeStart);

  // #399 — `endDate` is the last day with a session, and "10pm - 2am" ends the
  // morning after it. No parser gives an end clock for a text that names the
  // morning itself ("26 Dec, 10pm - 27 Dec, 2am"), so no day is added twice.
  const lastDay = result.endDate ?? result.date;
  const endTime = safeEnd
    ? formatSgtIso(safeStart ? sessionEndDay(lastDay, safeStart, safeEnd) : lastDay, safeEnd)
    : result.endDate
      ? formatSgtIso(result.endDate, null)
      : null;

  return [startTime, endTime];
}

/**
 * Build `YYYY-MM-DDTHH:MM:SS+08:00` from a SGT calendar date + optional `HH:MM`
 * wall-clock (null = SGT midnight).
 *
 * The SGT-offset literal is deliberately preserved rather than `Z`-converted:
 * existing tests assert the exact `+08:00` form, and downstream consumers like
 * SportsHub's `sgtDateComponents` read that suffix to skip the
 * date-shift-back-by-one path.
 */
function formatSgtIso(dateYmd: string, hhmm: string | null): string {
  const wallClock = hhmm ? `${dateYmd}T${hhmm}` : `${dateYmd}T00:00`;
  return fromSGTWallClock(wallClock).toISO({ suppressMilliseconds: true })!;
}
