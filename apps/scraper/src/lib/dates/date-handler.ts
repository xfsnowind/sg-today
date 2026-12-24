/**
 * Date/Time Handler Orchestrator
 *
 * `extractDateTime` is the single entry point for all date/time extraction. It
 * tries, in this order:
 *   0. An ISO datetime ("2026-05-16T19:30", "2026-05-16 19:30")
 *   1. DB rules (rule-engine.ts)
 *   2. Shared parsers (schedule-parser.ts), for text that names no calendar date
 *   3. Source-specific handler (handlers/{source}.ts)
 *   3.5. Shared parsers, for text that does
 */

import { formatSgtIso } from "@sg-today/types";
import { loadRules, tryRules } from "../rules/rule-engine.js";
import { parseMultiSessionNotes, type ScheduleResult } from "./schedule-parser.js";
import { parseISODateTime } from "./date-utils.js";
import { runEndDay } from "../occurrences/occurrence-generator.js";
import { fromSGTWallClock } from "./sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

export type { ScheduleResult } from "./schedule-parser.js";

/** Dates a source knows beside the text, as its listing writes them. The sistic handler reads them. */
export type DateHints = { startDate?: string | null; endDate?: string | null };

type SourceHandler = (rawText: string, hints?: DateHints) => ScheduleResult | null;

const sourceHandlers: Record<string, () => Promise<{ handle: SourceHandler }>> = {
  sistic: () => import("../handlers/sistic.js"),
  sportshub: () => import("../handlers/sportshub.js"),
  gbtb: () => import("../handlers/gbtb.js"),
  nparks: () => import("../handlers/nparks.js"),
  onepa: () => import("../handlers/onepa.js"),
  mandai: () => import("../handlers/mandai.js"),
  sentosa: () => import("../handlers/sentosa.js"),
  esplanade: () => import("../handlers/esplanade.js"),
  "national-gallery": () => import("../handlers/natgallery.js"),
  stb: () => import("../handlers/stb.js"),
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

/** Does the text name a calendar date, such as "16 May 2026" or "2026-05-16"? */
function hasExplicitDate(rawText: string): boolean {
  return /\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/.test(rawText) || /\d{4}-\d{2}-\d{2}/.test(rawText);
}

/** Layer 1: the source's learned rules (`date_format_rules`). */
async function byLearnedRule(rawText: string, source: string): Promise<ScheduleResult | null> {
  try {
    return tryRules(await loadRules(source), rawText);
  } catch {
    // Skip the rules for this text. A failed read, returned or thrown, is
    // already logged and reported by `loadRules` (#134).
    return null;
  }
}

/** Layers 2 and 3.5: the shared parsers (recurring, multi-session, grouped dates). */
function bySharedParsers(rawText: string, source: string): ScheduleResult | null {
  const result = parseMultiSessionNotes(rawText, undefined, source);
  return result?.date ? result : null;
}

/**
 * Layer 3: the source's own handler. Any result it returns ends the chain, one
 * without a date too (`NO_DATE`). A failure is reported (#292) and the text
 * carries on down the chain, as it did before: the event stays dated, by
 * layer 3.5 or the caller's DeepSeek backstop, whose answers are cached.
 */
async function bySourceHandler(
  rawText: string,
  source: string,
  hints?: DateHints,
): Promise<ScheduleResult | null> {
  const handle = await loadHandler(source);
  if (!handle) return null;
  try {
    return handle(rawText, hints);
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
    return null;
  }
}

/**
 * Extract date/time from raw text: the first layer that reads it answers. Null
 * when none does, and the caller then asks DeepSeek (`applyDateAutoFix`).
 */
export async function extractDateTime(
  rawText: string,
  source: string,
  hints?: DateHints,
): Promise<ScheduleResult | null> {
  if (!rawText || rawText.trim().length < 3) return null;
  // The source handler owns a text that names a calendar date: the shared
  // parsers read it only when the handler could not.
  const handlerFirst = hasExplicitDate(rawText);
  return (
    parseISODateTime(rawText) ??
    (await byLearnedRule(rawText, source)) ??
    (handlerFirst ? null : bySharedParsers(rawText, source)) ??
    (await bySourceHandler(rawText, source, hints)) ??
    (handlerFirst ? bySharedParsers(rawText, source) : null)
  );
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

  const startTime = sgtIsoIfReal(result.date, safeStart);

  const lastDay = result.endDate ?? result.date;
  const endDay =
    result.endDay ??
    (safeStart && safeEnd ? runEndDay(result.date, lastDay, safeStart, safeEnd) : lastDay);
  const endTime = safeEnd
    ? sgtIsoIfReal(endDay, safeEnd)
    : result.endDate
      ? sgtIsoIfReal(result.endDate, null)
      : null;

  // The start is null too when its day or minute does not exist, which the
  // return type leaves out.
  return [startTime!, endTime];
}

/**
 * `formatSgtIso` for a day and minute that exist, else null.
 *
 * The SGT-offset literal is deliberately preserved rather than `Z`-converted:
 * existing tests assert the exact `+08:00` form, and downstream consumers like
 * SportsHub's `sgtDateComponents` read that suffix to skip the
 * date-shift-back-by-one path.
 */
function sgtIsoIfReal(dateYmd: string, hhmm: string | null): string | null {
  const at = fromSGTWallClock(`${dateYmd}T${hhmm ?? "00:00"}`);
  return at.isValid ? formatSgtIso(at.toFormat("yyyy-MM-dd"), hhmm) : null;
}
