import { LLM_MODEL } from "@sg-today/types";
import { supabase } from "./supabase.js";
import { CATEGORY_BATCH_SOURCE, recordCallDetail, recordCategoryCall } from "./deepseek-stats.js";
import { putCachedDeepSeekCategory } from "./deepseek-category-cache.js";
import { clearCategoryKeywordCache } from "./category-keyword-cache.js";
import { fetchDeepSeekJsonWithUsage, sanitizeUntrusted, UNTRUSTED_NOTE } from "./deepseek.js";
import { recordCategoryFix } from "./autofix-buffer.js";

/**
 * Issue #5 — extract a generalizable keyword from an event title for the
 * `category_keywords` table. The goal: when DeepSeek corrects "Toastmasters
 * Public Speaking Club @ Bishan CC" to ["workshops"], the keyword
 * "toastmasters public speaking club" matches the same series at any
 * other venue without needing per-event corrections.
 *
 * Strategy:
 *   1. Strip "@ Venue" suffix
 *   2. Strip " - Venue" suffix
 *   3. Strip parenthetical date / qualifier suffix "(May 2026)" / "(Beginner)"
 *   4. Collapse internal whitespace + lowercase
 */
export function extractCategoryKeyword(title: string): string {
  return title
    .replace(/\s*[@—–\-—]\s*[^()]*$/u, "") // "@ Venue" / " - Venue"
    .replace(/\s*\([^)]*\)\s*$/u, "") // "(May 2026)" / "(Beginner)"
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Issue #5 — build category_keywords rows from a DeepSeek correction.
 * Skips 'others' / 'free' (former is fallback noise; latter is a flag,
 * not a category). Returns one row per non-skip category. Empty when
 * keyword extraction fails (e.g. title was only a venue suffix).
 */
export interface BuiltKeywordRule {
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  source_event_count: number;
}

const SKIP_CATEGORIES = new Set(["others", "free"]);

const MONTH_OR_DAY =
  /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;

/**
 * Admission guard for a learned anchor. An anchor derived from a noise-only
 * title carries no category signal, and because a Step 0 hit skips the hardcoded
 * block entirely (see `categorize.ts`), such a rule REPLACES a classification
 * the hardcoded rules would have got right rather than merely adding a tag.
 *
 * Production on 2026-08-10 held the worst case: keyword `"2026"` -> `sports`
 * (onepa), matching 3,247 events by title alone. Word-boundary matching cannot
 * help there — `"2026"` is a whole word — so the fix has to be on the write side.
 *
 * Rejected: pure digit runs (with or without an ordinal), a bare month/weekday
 * token optionally carrying a year, anything with no alphanumerics, and anchors
 * under 4 alphanumeric characters (the production acronym fragments `"co"`,
 * `"m3"`, `"sv"`, `"wec"`, ...).
 *
 * A year inside a longer title is fine (`"coldplay world tour 2026"`) — the
 * anchor still identifies the event. Length is counted in CODEPOINTS over the
 * whole string for CJK: `"音乐会"` is 3 real words' worth of signal and must not
 * fall foul of an ASCII-shaped floor.
 */
export function isUsableCategoryKeyword(keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;

  const alnum = kw.replace(/[^\p{L}\p{N}]/gu, "");
  if (!alnum) return false;

  // Pure numbers carry no category signal: "2026", "20260606", "9th".
  if (/^\d+(st|nd|rd|th)?$/.test(alnum)) return false;

  // A bare month/weekday, optionally with a year: "may", "july'26", "sept 2026".
  const noYear = kw
    .replace(/['’]?\d{2,4}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (MONTH_OR_DAY.test(noYear)) return false;

  // Anything non-ASCII (CJK and friends) is measured by codepoint: a 2-3
  // character Chinese anchor is a real word, unlike a 2-3 letter ASCII acronym.
  if (/[^\p{ASCII}]/u.test(alnum)) return [...alnum].length >= 2;

  return alnum.length >= 4;
}

/**
 * Issue #5 — detect events whose computed category is "suspicious"
 * enough to send to DeepSeek for reclassification. Two signals:
 *
 *   1. `["others"]` is the only non-free category — no keyword matched
 *      at all, so the event landed in the fallback bucket.
 *   2. `sistic` / `sportshub` event with `["arts"]` only — those venues
 *      host plenty of music concerts that get mis-categorised as arts
 *      because "concert"/"live"/etc. don't always trigger the music
 *      keyword block.
 *
 * Used by both:
 *   - `runCategoryFix` (the post-scrape cron's pre-filter), and
 *   - `lib/upsert.ts` (the inline category-fix-buffer enqueue path
 *     wired up in PR 5 of inline-autofix-removal).
 *
 * Both call sites stay in sync because they share this predicate.
 */
export function isSuspiciousCategory(category: string[], source: string): boolean {
  const nonFree = category.filter((c) => c !== "free");

  // Signal 1: "others" is the only real category
  if (nonFree.length === 1 && nonFree[0] === "others") return true;

  // Signal 2: sistic/sportshub with only "arts" (no "music")
  if (
    (source === "sistic" || source === "sportshub") &&
    nonFree.length === 1 &&
    nonFree[0] === "arts"
  ) {
    return true;
  }

  return false;
}

export function buildKeywordRules(
  ev: { title: string; source: string },
  categories: string[],
): BuiltKeywordRule[] {
  const keyword = extractCategoryKeyword(ev.title);
  // Withhold the reusable rule when the anchor carries no category signal. The
  // DeepSeek correction to events.category still stands — only the rule is
  // dropped, exactly as for an empty keyword.
  if (!isUsableCategoryKeyword(keyword)) return [];
  const useful = categories.filter((c) => !SKIP_CATEGORIES.has(c));
  return useful.map((category) => ({
    keyword,
    category,
    source: ev.source,
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: true,
    source_event_count: 1,
  }));
}

const VALID_CATEGORIES = ["music", "arts", "food", "sports", "family", "workshops", "others"];

const SYSTEM_PROMPT = `You are a category classifier for Singapore events. Return JSON only, no markdown fences.

Valid categories: music, arts, food, sports, family, workshops, others
- music: concerts, live music, DJ sets, musicals, K-pop, orchestra
- arts: exhibitions, galleries, theatre, heritage tours, film, comedy, dance performances
- food: food festivals, dining, cooking classes, food tours, pub crawls
- sports: running, yoga, fitness, martial arts, swimming, cycling, esports
- family: kids events, storytelling, playground, toddler activities
- workshops: workshops, seminars, meditation, craft sessions, courses, training
- others: networking, social meetups, flea markets, conferences, summits

An event can have multiple categories (e.g., a kids workshop = ["workshops", "family"]).
Do NOT include "free" — that is handled separately.${UNTRUSTED_NOTE}`;

export function buildCategoryPrompt(
  events: Array<{ id: string; title: string; description: string | null; source: string }>,
): string {
  // SEC-3 (round-5): the scraped title/description are untrusted — wrap them in
  // <untrusted_data> and strip any embedded delimiter (sanitizeUntrusted), the
  // same defense the date/price/ai-fix prompts already apply. The id/source are
  // internal values, left as-is.
  const eventList = events
    .map((e) => {
      const title = sanitizeUntrusted(e.title, 200);
      const desc = e.description ? ` — ${sanitizeUntrusted(e.description, 200)}` : "";
      return `- id="${e.id}" [${e.source}] <untrusted_data>"${title}"${desc}</untrusted_data>`;
    })
    .join("\n");

  return `Classify these Singapore events into categories. For each event, return the most appropriate category array.

Events:
${eventList}

Return JSON object with "results" array. Use the exact id from each event:
{ "results": [ { "id": "exact-event-id", "category": ["cat1", "cat2"] }, ... ] }

Rules:
- Use your world knowledge: artist names, venue types, event series
- A concert by a known musician/band → include "music"
- A comedy show/standup → "arts" (not "music")
- If truly uncategorizable → ["others"]
- Be concise, return only the JSON`;
}

interface CategoryFixResult {
  id: string;
  category: string[];
}

/**
 * Shape accepted by `processBatch` — one suspicious event with the fields
 * needed to (a) prompt DeepSeek, (b) compare DeepSeek's reply to the current
 * value, (c) build keyword rows.
 */
export interface SuspiciousCategoryEvent {
  id: string;
  /** Stable source-defined identifier — the cache key for
   * deepseek_category_cache. Optional only because some legacy
   * test fixtures don't supply it; production rows always do. */
  source_id?: string;
  title: string;
  description: string | null;
  source: string;
  category: string[];
  is_free?: boolean;
}

async function callDeepSeekCategory(
  events: Array<{ id: string; title: string; description: string | null; source: string }>,
): Promise<CategoryFixResult[]> {
  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return [];
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn("[category-fix] DEEPSEEK_API_KEY not set, skipping");
    return [];
  }

  // Audit-mode counter (no-op when not running under audit). Counts the batch
  // and the events inside it; the API charge is per-batch.
  recordCategoryCall(events.length);

  try {
    const { parsed, usage, attempts, timedOut } = await fetchDeepSeekJsonWithUsage(
      {
        model: LLM_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildCategoryPrompt(events) },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
      },
      apiKey,
      "category-fix",
    );

    // Digest call log. The API charge is per BATCH (events span several
    // sources), so one row under the synthetic `category-batch` source with an
    // "N events" label — not one row per event.
    recordCallDetail({
      source: CATEGORY_BATCH_SOURCE,
      kind: "category",
      title: `${events.length} event${events.length === 1 ? "" : "s"}`,
      outcome: parsed ? "resolved" : "failed",
      ...(usage ? { usage } : {}),
      attempts,
      ...(timedOut ? { timed_out: true } : {}),
    });

    if (!parsed) return [];

    // DeepSeek may return { results: [...] } or just [...]
    const results: CategoryFixResult[] = Array.isArray(parsed)
      ? (parsed as CategoryFixResult[])
      : ((parsed as { results?: CategoryFixResult[] }).results ?? []);

    // Validate: only keep results with valid categories
    const valid = results.filter(
      (r) =>
        r.id &&
        Array.isArray(r.category) &&
        r.category.length > 0 &&
        r.category.every((c: string) => VALID_CATEGORIES.includes(c)),
    );
    console.log(
      `[category-fix] DeepSeek returned ${results.length} results, ${valid.length} valid`,
    );
    return valid;
  } catch (err) {
    console.error(`[category-fix] Error: ${err}`);
    return [];
  }
}

/**
 * Detect events with suspicious categories and fix them via DeepSeek.
 *
 * Suspicious signals:
 * 1. "others" as sole non-free category — no keyword matched at all
 * 2. sistic/sportshub with only "arts" — might be music concerts with artist names
 */
export async function runCategoryFix(): Promise<{ fixed: number; total: number }> {
  // Query suspicious events from DB
  const { data: events, error } = await supabase
    .from("events")
    .select("id, title, description, source, category, is_free")
    .eq("status", "active");

  if (error || !events) {
    console.error("[category-fix] Failed to query events:", error?.message);
    return { fixed: 0, total: 0 };
  }

  const suspicious = events.filter((ev) => isSuspiciousCategory(ev.category ?? [], ev.source));

  if (suspicious.length === 0) {
    return { fixed: 0, total: 0 };
  }

  console.log(
    `[category-fix] Found ${suspicious.length} suspicious events, sending to DeepSeek...`,
  );

  // Process in batches of 20 to avoid token limits
  const BATCH_SIZE = 20;
  let totalFixed = 0;
  let totalKeywords = 0;

  for (let i = 0; i < suspicious.length; i += BATCH_SIZE) {
    const batch = suspicious.slice(i, i + BATCH_SIZE) as SuspiciousCategoryEvent[];
    const { fixed, keywordsLearned } = await processBatch(batch);
    totalFixed += fixed;
    totalKeywords += keywordsLearned;
  }

  console.log(
    `[category-fix] Done: ${totalFixed} categories updated, ${totalKeywords} keyword rules persisted`,
  );
  return { fixed: totalFixed, total: suspicious.length };
}

/**
 * Send one batch (≤ 20 events) to DeepSeek and persist the corrections.
 *
 * Extracted from `runCategoryFix` so it can be reused by the inline
 * `lib/category-fix-buffer.ts` flush path. Pure function — no batch
 * orchestration, no DB query for "find suspicious"; caller decides which
 * events go in.
 *
 * Returns `{ fixed, keywordsLearned }`. Cache invalidation
 * (`clearCategoryKeywordCache`) happens here when at least one keyword
 * row was written, so callers don't need to remember to do it.
 */
export async function processBatch(
  batch: SuspiciousCategoryEvent[],
): Promise<{ fixed: number; keywordsLearned: number }> {
  if (batch.length === 0) return { fixed: 0, keywordsLearned: 0 };

  const results = await callDeepSeekCategory(batch);
  let fixed = 0;
  let keywordsLearned = 0;

  for (const result of results) {
    const original = batch.find((e) => e.id === result.id);
    if (!original) continue;

    const origNonFree = original.category.filter((c) => c !== "free");
    const newNonFree = result.category;

    // Skip if DeepSeek returned the same categories
    if (
      origNonFree.length === newNonFree.length &&
      origNonFree.every((c) => newNonFree.includes(c))
    ) {
      continue;
    }

    // Preserve "free" status from original
    const hasFree = original.category.includes("free");
    const finalCategory = hasFree ? [...newNonFree, "free"] : newNonFree;

    const { error: updateError } = await supabase
      .from("events")
      .update({ category: finalCategory })
      .eq("id", result.id);

    if (updateError) continue;

    console.log(
      `[category-fix] ${original.title.substring(0, 50)} [${original.source}]: ${JSON.stringify(origNonFree)} → ${JSON.stringify(newNonFree)}`,
    );
    fixed++;

    // Cross-cron answer cache. Write the corrected categories so a
    // future scrape with this same (source, source_id) skips the
    // DeepSeek batch entirely (see lib/deepseek-category-cache.ts).
    // Errors are non-fatal — log and continue, same pattern as date
    // cache. Skip when source_id missing (legacy fixture only).
    if (original.source_id) {
      try {
        await putCachedDeepSeekCategory(original.source, original.source_id, finalCategory);
      } catch (err) {
        console.warn(
          `[category-fix] deepseek_category_cache write failed for ${original.source}/${original.source_id}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    // Issue #5 — sticky learning. Persist the correction as
    // category_keywords rows so the next cron's upsertEvents recompute
    // produces the corrected category instead of clobbering it.
    const rules = buildKeywordRules({ title: original.title, source: original.source }, newNonFree);
    let ruleSaved = false;
    let ruleSaveError: string | undefined;
    if (rules.length > 0) {
      const { error: kwError } = await supabase
        .from("category_keywords")
        .upsert(rules, { onConflict: "keyword,category,source,match_scope" });
      if (kwError) {
        console.error(
          `[category-fix] failed to persist keyword rules for ${original.id}: ${kwError.message}`,
        );
        ruleSaveError = kwError.message;
      } else {
        ruleSaved = true;
        keywordsLearned += rules.length;
      }
    }

    recordCategoryFix({
      title: original.title,
      source: original.source,
      oldCategory: origNonFree,
      newCategory: newNonFree,
      ruleSaved,
      ruleSaveError,
    });
  }

  if (keywordsLearned > 0) {
    clearCategoryKeywordCache();
  }

  return { fixed, keywordsLearned };
}
