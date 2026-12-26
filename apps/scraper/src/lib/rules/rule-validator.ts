/**
 * I8 — Pre-persist rule validation for DeepSeek-learned date_format_rules.
 * (docs/audits/event/2026-06-21-improvement-roadmap.md §I8, F6)
 *
 * Problem: the 2026-06-21 audit's P0c finding (3 NParks events with
 * midnight-time placeholders) was traced to suspected `date_format_rules`
 * poisoning — DeepSeek learned a high-confidence rule whose `extract_logic` got
 * the calendar date right but returned "00:00" for the time, and the next
 * scrape's `tryRules` overwrote the card-parser's correct time with midnight.
 * The nparks.ts guard (commit 2881b7a) defends *reads*; this closes the *write*
 * side by replaying a candidate rule against verified history before persisting.
 *
 * Policy (revised 2026-08-10):
 *   1. SELF-CHECK, authoritative — the rule must extract a usable date or time
 *      from its own `examples` (the text that triggered learning). A rule that
 *      can't parse the format it was learned for is rejected outright. A
 *      date-ONLY result is valid: many real formats carry no clock time (SISTIC's
 *      "Sat, 29 Aug - Sun, 30 Aug 2026"), so the P0c midnight check applies only
 *      when the example actually contains a time.
 *   2. REGRESSION CHECK — replay against recent `events` rows of the source that
 *      do not wait for review. Only a sample the rule MATCHES can convict it: an
 *      hour >30min off, midnight included, is the P0c signature and is fatal.
 *      A sample it doesn't match is N/A — a different format, not a defect.
 *   3. Conservative-accept when neither check has evidence, so a brand-new
 *      source can still bootstrap its first rule.
 *
 * Why step 2 counts only matches: the original policy required ≥2 of 3 recent
 * rows to round-trip, but those rows are sampled by recency, not by format,
 * while a learned rule targets ONE format. Narrow rules therefore scored 0/3 and
 * were unpersistable — in production 7 of 7 learned rules were rejected this
 * way, so nothing ever persisted and the same rules were re-learned (at ~10x
 * the token cost of the date extraction itself) on every scrape. The §I8
 * roadmap entry predicted "no behaviour change for healthy rules"; that
 * prediction was wrong, and this restores the intent.
 */

import { sgtDate } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { supabase } from "../store/supabase.js";
import { tryRules, type RuleResult } from "./rule-engine.js";
import { formatSgtIso, isSGTMidnight, type DateFormatRule } from "@sg-today/types";

/**
 * Widened from 3: now that a non-matching sample is N/A rather than a failure,
 * a 3-row window frequently carries zero evidence about a narrow rule. A larger
 * window costs the same single query and gives the regression check a real
 * chance of finding a format the rule actually touches.
 */
const SAMPLE_LIMIT = 25;
const TOLERANCE_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Shape of the rule a DeepSeek response carries — what `learnDateRule` passes to
 * `saveRule()`. Subset of `DateFormatRule` (no DB id / source / timestamps yet).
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
 * Build a synthetic `DateFormatRule` so `tryRules` can execute the candidate.
 * DB-only fields are stubbed — `tryRules` only reads `regex_pattern`,
 * `extract_logic`, and `is_active`.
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
 * Combine "YYYY-MM-DD" + "HH:MM" into the `+08:00` ISO format the scraper
 * persists. Null if either side is malformed.
 */
function buildIsoFromParts(date: string, hhmm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(":");
  const h = String(parseInt(hStr, 10)).padStart(2, "0");
  return formatSgtIso(date, `${h}:${mStr}`);
}

/**
 * Outcome of replaying a candidate against one historical sample.
 *
 * `na` is the load-bearing distinction: a learned rule targets ONE format, so a
 * sample in a different format is no evidence either way. Collapsing `na` into
 * `fail` is what made every narrow rule unpersistable (7/7 rejected at `0/3`).
 */
type SampleVerdict = "pass" | "fail" | "na";

/**
 * Replay the candidate rule against a single historical sample.
 *
 * `pass`  — matched, within 30 min of the stored start_time.
 * `fail`  — matched but disagreed by >30 min: midnight for a 10:00 event (P0c).
 * `na`    — didn't match / extracted no time: different format, no evidence.
 *           Nor is a row stored at SGT midnight, which is a day without its hour:
 *           gbtb has such rows for texts that say "10.00am" (#735).
 */
function ruleRoundTripsSample(rule: DateFormatRule, sample: HistoricalSample): SampleVerdict {
  let result: RuleResult | null;
  try {
    result = tryRules([rule], sample.raw_date_text, { candidate: true });
  } catch {
    // A throw on unrelated text is not evidence the rule is wrong for its own
    // format; the self-check covers the text that matters.
    return "na";
  }
  if (!result) return "na"; // regex didn't match this format
  if (!result.start) return "na"; // matched but carries no time to compare
  if (isSGTMidnight(sample.start_time)) return "na";

  // Combine the rule's "HH:MM" with the SAMPLE's SGT calendar date so both sides
  // are comparable instants. We deliberately don't trust the rule's own .date —
  // that's the rule's interpretation, not the sample's ground truth.
  const candidateIso = buildIsoFromParts(sgtDate(sample.start_time), result.start);
  if (!candidateIso) return "na";

  const sampleMs = Date.parse(sample.start_time);
  const candidateMs = Date.parse(candidateIso);
  if (Number.isNaN(sampleMs) || Number.isNaN(candidateMs)) return "na";

  return Math.abs(candidateMs - sampleMs) <= TOLERANCE_MS ? "pass" : "fail";
}

/**
 * Does this text carry a clock time at all?
 *
 * Gates the P0c midnight check: "resolved to 00:00" is only suspicious when
 * there was a real time to resolve. Matches "7pm", "10:30am", "19:00", "10.30pm"
 * — deliberately NOT a bare "2026" or a day number.
 */
function exampleHasTime(text: string): boolean {
  return /\d{1,2}\s*[:.]\s*\d{2}|\d{1,2}\s*(am|pm)\b/i.test(text);
}

/**
 * Does the rule parse the text it was learned FROM?
 *
 * This is the authoritative check — a rule's job is its own format. Returns
 * `null` when there is no example to test (older payloads), so the caller can
 * fall back to the historical check rather than block learning.
 */
function passesSelfCheck(rule: DateFormatRule, examples: string[]): boolean | null {
  const usable = examples.filter((e) => typeof e === "string" && e.trim() !== "");
  if (usable.length === 0) return null;

  for (const example of usable) {
    let result: RuleResult | null;
    try {
      result = tryRules([rule], example, { candidate: true });
    } catch {
      return false;
    }
    // A null result already means "no usable output": `tryRules` itself requires
    // a date and discards anything without one, so reaching here implies
    // result.date is set. A date with NO time is a legitimate answer — SISTIC's
    // "Sat, 29 Aug - Sun, 30 Aug 2026" carries no clock time at all, and
    // demanding a non-null `start` rejected exactly the date-range rules this
    // validator exists to admit.
    if (!result) continue;

    // The P0c midnight guard only means something when the example actually
    // carries a time: inventing 00:00 for text that HAS a real time is the
    // poisoning signature, while returning no time for text that has none is
    // simply correct.
    if (exampleHasTime(example) && result.start === "00:00") continue;

    return true;
  }
  return false;
}

async function fetchHistoricalSamples(source: string): Promise<HistoricalSample[]> {
  const { data, error } = await supabase
    .from("events")
    .select("raw_date_text, start_time, review_status")
    .eq("source", source)
    .not("raw_date_text", "is", null)
    .not("start_time", "is", null)
    // Every row but one that waits for review. `in (null, …)` never matches a NULL,
    // which is what most rows have, so onepa had 19 rows to check against of 14,179 (#735).
    .or("review_status.is.null,review_status.eq.confirmed,review_status.eq.auto_resolved")
    .order("created_at", { ascending: false })
    // One upsert gives all its rows the same created_at.
    .order("id")
    .limit(SAMPLE_LIMIT);

  if (error) {
    // Non-fatal: log + conservative-accept rather than gate on a transient
    // Supabase blip. This validator is defence-in-depth; the `00:00` guard in
    // nparks.ts is the primary defence. The digest says that the rule went unchecked.
    console.warn(`[rule-validator] fetchHistoricalSamples failed for ${source}:`, error.message);
    recordStructureWarning({
      source,
      selector: "events read, learned rule check",
      detail: "stored rows not read — a learned date rule was judged without them",
      sample: error.message,
      kind: "database",
    });
    return [];
  }

  type RowShape = {
    raw_date_text: string | null;
    start_time: string | null;
    review_status: string | null;
  };
  const rows: RowShape[] = data ?? [];
  return rows
    .filter(
      (r): r is RowShape & { raw_date_text: string; start_time: string } =>
        r.raw_date_text != null && r.start_time != null,
    )
    .map((r) => ({ raw_date_text: r.raw_date_text, start_time: r.start_time }));
}

/**
 * Validate a candidate against historical samples BEFORE persisting it to
 * `date_format_rules`. `false` = reject; the candidate is dropped (logged) so the
 * next scrape's DeepSeek call can try again.
 */
export async function validateRuleBeforePersist(
  source: string,
  candidate: CandidateRule,
): Promise<boolean> {
  const rule = toEphemeralRule(source, candidate);

  // 1. Self-check — authoritative. A rule that can't parse its own learned
  //    format is broken no matter what history says.
  const selfCheck = passesSelfCheck(rule, candidate.examples ?? []);
  if (selfCheck === false) {
    console.warn(
      `[rule-validator] Rule rejected for ${source}/${candidate.pattern_name}: ` +
        `failed self-check — extracts no usable date/time from its own example(s) ` +
        `(or resolved to midnight for an example that carries a real time).`,
    );
    return false;
  }

  // 2. Regression check — only samples the rule actually MATCHES can convict it.
  //    A non-matching sample is a different format, not a defect (see
  //    SampleVerdict). This is what I8 was really guarding: a rule that matches
  //    and gets the time wrong.
  const samples = await fetchHistoricalSamples(source);
  const failures = samples.filter((s) => ruleRoundTripsSample(rule, s) === "fail").length;

  if (failures > 0) {
    console.warn(
      `[rule-validator] Rule rejected for ${source}/${candidate.pattern_name}: ` +
        `${failures}/${samples.length} historical samples MATCHED but resolved to ` +
        `midnight or disagreed by >30min (P0c signature).`,
    );
    return false;
  }

  // No self-check possible and no historical evidence: conservative-accept so a
  // brand-new source can still bootstrap its first rule.
  return true;
}
