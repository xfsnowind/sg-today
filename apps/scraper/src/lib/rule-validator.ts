/**
 * I8 — Pre-persist rule validation for DeepSeek-learned date_format_rules.
 *
 * Problem (from docs/audits/event/2026-06-21-improvement-roadmap.md §I8):
 *
 *   The 2026-06-21 audit's P0c finding (3 NParks events with midnight-time
 *   placeholders) was traced to *suspected* `date_format_rules` poisoning:
 *   DeepSeek learned a high-confidence rule whose `extract_logic` correctly
 *   extracted the calendar date but mis-derived the time (returned
 *   "00:00"). When the next scrape ran, `tryRules` applied the poisoned
 *   rule and overwrote the card-parser's correct time with midnight.
 *
 *   The consumer-side guard in `apps/scraper/src/sources/nparks.ts` (commit
 *   2881b7a) defends *reads* — it rejects the pipeline result when
 *   `extracted.start === "00:00"`. This file closes the *write*-side gap:
 *   before persisting any learned rule, replay it against historical
 *   `raw_date_text` samples for the same source and reject it if the rule
 *   disagrees with already-verified data.
 *
 * Validation policy:
 *
 *   1. Fetch up to 3 `events` rows for the source where:
 *        - `raw_date_text IS NOT NULL`
 *        - `start_time IS NOT NULL`
 *        - `review_status IN (null, 'confirmed', 'auto_resolved')`  ← trust only
 *          rows that scrape pipeline or admin has already validated
 *      Order by `created_at DESC` (most-recent first — those most likely
 *      to reflect the current source HTML template).
 *
 *   2. For each sample, apply the candidate rule via `tryRules([rule], …)`.
 *      A sample is "round-tripped cleanly" iff ALL of:
 *        - rule produced a non-null `start` (it matched + extracted).
 *        - `start !== "00:00"` (the P0c smoking gun).
 *        - the produced start, combined with the sample's date, is within
 *          30 minutes of the sample's existing `start_time`.
 *
 *   3. Reject the rule unless ≥ 2 of 3 samples round-trip cleanly.
 *
 *   4. Conservative-accept when fewer than 2 samples are available — a
 *      brand-new source has no history; gating the first rule would
 *      block the rule-learning loop from ever bootstrapping.
 *
 * Cite: F6 in the roadmap. Audit doc P0c follow-up.
 */

import { supabase } from "./supabase.js";
import { tryRules, type RuleResult } from "./rule-engine.js";
import type { DateFormatRule } from "@sg-today/types";

const SAMPLE_LIMIT = 3;
const MIN_PASSES = 2;
const TOLERANCE_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Shape of the rule a DeepSeek response carries — same as what
 * `auto-fix.ts` passes to `saveRule()`. Subset of `DateFormatRule` (no DB
 * id / source / timestamps yet).
 */
export interface CandidateRule {
  pattern_name: string;
  regex_pattern: string;
  extract_function: string;
  examples: string[];
}

interface HistoricalSample {
  raw_date_text: string;
  start_time: string;
}

/**
 * Build a synthetic `DateFormatRule` from the candidate so `tryRules` can
 * execute it. The DB-only fields (id, source, timestamps) are stubbed —
 * `tryRules` only reads `regex_pattern`, `extract_logic`, and
 * `is_active`.
 */
function toEphemeralRule(source: string, candidate: CandidateRule): DateFormatRule {
  return {
    id: "candidate",
    source,
    pattern_name: candidate.pattern_name,
    regex_pattern: candidate.regex_pattern,
    extract_logic: candidate.extract_function,
    example_input: candidate.examples[0] ?? null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: new Date().toISOString(),
  };
}

/**
 * Combine a "YYYY-MM-DD" date and a "HH:MM" wall-clock into the same
 * `+08:00` ISO format the scraper persists. Returns null if either side
 * is malformed.
 */
function buildIsoFromParts(date: string, hhmm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(":");
  const h = String(parseInt(hStr, 10)).padStart(2, "0");
  return `${date}T${h}:${mStr}:00+08:00`;
}

/**
 * Extract the "YYYY-MM-DD" SGT date from a stored ISO timestamp.
 * Stored start_time is `…T..:..:..+08:00`; we read the date component as
 * the SGT calendar date. We do NOT use `new Date(...).toISOString()`
 * because the host timezone would shift UTC midnight by ±8h.
 */
function sgtDateOfStoredIso(iso: string): string | null {
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})T/);
  return m ? m[1] : null;
}

/**
 * Replay the candidate rule against a single historical sample. Returns
 * true iff the rule produces a non-midnight start within 30 min of the
 * sample's already-verified start_time.
 */
function ruleRoundTripsSample(rule: DateFormatRule, sample: HistoricalSample): boolean {
  let result: RuleResult | null;
  try {
    result = tryRules([rule], sample.raw_date_text);
  } catch {
    return false;
  }
  if (!result) return false;
  if (!result.start) return false; // rule didn't extract a time
  if (result.start === "00:00") return false; // P0c smoking gun

  // Sample's stored start_time gives us the verified wall-clock; combine
  // the rule's "HH:MM" with the sample's SGT calendar date so both sides
  // are comparable as instants. We DON'T trust the rule's own .date —
  // that's the rule's date interpretation, not the sample's ground truth.
  const sampleDate = sgtDateOfStoredIso(sample.start_time);
  if (!sampleDate) return false;

  const candidateIso = buildIsoFromParts(sampleDate, result.start);
  if (!candidateIso) return false;

  const sampleMs = Date.parse(sample.start_time);
  const candidateMs = Date.parse(candidateIso);
  if (Number.isNaN(sampleMs) || Number.isNaN(candidateMs)) return false;

  return Math.abs(candidateMs - sampleMs) <= TOLERANCE_MS;
}

async function fetchHistoricalSamples(source: string): Promise<HistoricalSample[]> {
  const { data, error } = await supabase
    .from("events")
    .select("raw_date_text, start_time, review_status")
    .eq("source", source)
    .not("raw_date_text", "is", null)
    .not("start_time", "is", null)
    .in("review_status", [null, "confirmed", "auto_resolved"])
    .order("created_at", { ascending: false })
    .limit(SAMPLE_LIMIT);

  if (error) {
    // Non-fatal: log + conservative-accept (don't gate on a transient
    // Supabase blip). The whole validator is defence-in-depth; the
    // consumer-side `00:00` guard in nparks.ts is the primary defence.
    console.warn(`[rule-validator] fetchHistoricalSamples failed for ${source}:`, error.message);
    return [];
  }

  type RowShape = {
    raw_date_text: string | null;
    start_time: string | null;
    review_status: string | null;
  };
  const rows = (data ?? []) as RowShape[];
  return rows
    .filter(
      (r): r is RowShape & { raw_date_text: string; start_time: string } =>
        r.raw_date_text != null && r.start_time != null,
    )
    .map((r) => ({ raw_date_text: r.raw_date_text, start_time: r.start_time }));
}

/**
 * Validate a candidate rule against historical samples BEFORE persisting
 * it to `date_format_rules`. Returns `true` to persist, `false` to
 * reject. Rejection is logged; the candidate rule is silently dropped so
 * the next scrape's DeepSeek call can try again.
 */
export async function validateRuleBeforePersist(
  source: string,
  candidate: CandidateRule,
): Promise<boolean> {
  const samples = await fetchHistoricalSamples(source);

  // Conservative-accept when we don't have enough samples to convict.
  if (samples.length < MIN_PASSES) {
    return true;
  }

  const rule = toEphemeralRule(source, candidate);
  let passes = 0;
  for (const sample of samples) {
    if (ruleRoundTripsSample(rule, sample)) passes++;
  }

  if (passes >= MIN_PASSES) return true;

  console.warn(
    `[rule-validator] Rule rejected for ${source}/${candidate.pattern_name}: ` +
      `${passes}/${samples.length} historical samples round-tripped ` +
      `(min required: ${MIN_PASSES}). Likely midnight-time / off-by-Nh / no-match.`,
  );
  return false;
}
