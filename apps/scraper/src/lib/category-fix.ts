import { readErrorMessage } from "@sg-today/supabase-client";
import { LLM_MODEL } from "@sg-today/types";
import { supabase } from "./supabase.js";
import { CATEGORY_BATCH_SOURCE, recordCallDetail, recordCategoryCall } from "./deepseek-stats.js";
import {
  getCachedCategoriesBySourceId,
  putCachedDeepSeekCategory,
} from "./deepseek-category-cache.js";
import { clearCategoryKeywordCache } from "./category-keyword-cache.js";
import { fetchDeepSeekJsonWithUsage, sanitizeUntrusted, UNTRUSTED_NOTE } from "./deepseek.js";
import { recordCategoryFix } from "./autofix-buffer.js";
import { anchorText, withOwnFree } from "./categorize.js";
import { sumReasoning } from "./reasoning-usage.js";
import { recordStructureWarning } from "./structure-warnings.js";

/**
 * Extract a generalizable keyword from an event title for the
 * `category_keywords` table, by stripping venue and parenthetical suffixes. The
 * goal: when DeepSeek corrects "Toastmasters Public Speaking Club @ Bishan CC"
 * to ["workshops"], the keyword "toastmasters public speaking club" matches the
 * same series at any other venue without a per-event correction.
 */
export function extractCategoryKeyword(title: string): string {
  return anchorText(
    title
      // "@ Venue" / " - Venue". Whitespace is REQUIRED around the separator,
      // otherwise a joint hyphenated word is cut mid-word: `\s*` truncated 573 of
      // 10,726 production anchors, "K-bridge Social Mix" -> "k" (which
      // isUsableCategoryKeyword then vetoes, so the event learned nothing at all)
      // and "Building Multi-Agent AI Systems" -> "building multi". `@` keeps
      // optional whitespace — it is never part of a word.
      .replace(/(?:\s*@\s*|\s+[—–-]\s+)[^()]*$/u, "")
      .replace(/\s*\([^)]*\)\s*$/u, ""), // "(May 2026)" / "(Beginner)"
  );
}

/**
 * Rows built from a DeepSeek correction. Skips 'others' / 'free' (former is
 * fallback noise; latter is a flag, not a category). One row per non-skip
 * category; empty when keyword extraction fails.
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

const MONTH_OR_DAY =
  /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;

/**
 * Admission guard for a learned anchor. An anchor derived from a noise-only
 * title carries no category signal, and because a Step 0 hit skips the hardcoded
 * block entirely (see `categorize.ts`), such a rule REPLACES a classification
 * the hardcoded rules would have got right rather than merely adding a tag.
 *
 * The guard must be on the WRITE side: production's worst case was `"2026"` ->
 * `sports`, matching 3,247 events by title alone, and word-boundary matching
 * cannot help because `"2026"` IS a whole word.
 *
 * A year inside a longer anchor is fine (`"coldplay world tour 2026"`) — the
 * anchor still identifies the event. Length is counted in CODEPOINTS so CJK
 * clears an ASCII-shaped floor: `"音乐会"` is 3 real words' worth of signal.
 */
export function isUsableCategoryKeyword(keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;

  const alnum = kw.replace(/[^\p{L}\p{N}]/gu, "");
  if (!alnum) return false;

  // Pure numbers carry no category signal.
  if (/^\d+(st|nd|rd|th)?$/.test(alnum)) return false;

  // A bare month/weekday, optionally carrying a year.
  const noYear = kw
    .replace(/['’]?\d{2,4}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (MONTH_OR_DAY.test(noYear)) return false;

  // A 2-3 character Chinese anchor is a real word, unlike a 2-3 letter ASCII
  // acronym ("co", "m3", "wec", ... all seen in production).
  if (/[^\p{ASCII}]/u.test(alnum)) return [...alnum].length >= 2;

  return alnum.length >= 4;
}

/**
 * Detect events whose computed category is "suspicious" enough to send to
 * DeepSeek for reclassification. Two signals:
 *
 *   1. `["others"]` is the only non-free category — no keyword matched at all,
 *      so the event landed in the fallback bucket.
 *   2. `sistic` / `sportshub` with `["arts"]` only — those venues host plenty of
 *      music concerts that miss the music keyword block.
 *
 * Shared by `runCategoryFix` and `lib/upsert.ts` so the two stay in sync.
 */
export function isSuspiciousCategory(category: string[], source: string): boolean {
  const nonFree = category.filter((c) => c !== "free");

  if (nonFree.length === 1 && nonFree[0] === "others") return true;

  if (
    (source === "sistic" || source === "sportshub") &&
    nonFree.length === 1 &&
    nonFree[0] === "arts"
  ) {
    return true;
  }

  return false;
}

/**
 * Longest mechanical anchor we accept as-is. At or below this, the anchor is
 * already specific enough to reuse and asking DeepSeek to shorten it would buy
 * nothing — see `ANCHOR_WORD_LIMIT` usage in `category-fix-buffer.ts`.
 */
export const ANCHOR_WORD_LIMIT = 3;

/**
 * Does this event need DeepSeek to propose a reusable anchor, or is the
 * mechanical one already short enough?
 *
 * Measured over 581 suspicious production events: 27.7% land at <=3 words. Such
 * an event keeps its mechanical anchor (processBatch ignores a model anchor for
 * it), and a batch made only of such events omits the anchor task
 * (`chunkCategoryBatches`).
 */
export function needsAnchorSuggestion(title: string): boolean {
  const words = extractCategoryKeyword(title).split(/\s+/).filter(Boolean).length;
  return words > ANCHOR_WORD_LIMIT;
}

/**
 * Chunk events to `size` in arrival order. A chunk asks for anchors when ANY of
 * its events needs one; a chunk where none does omits the anchor task.
 *
 * Replaced `partitionAnchorBatches` on 2026-11-14 (owner's call). That split
 * kept batches homogeneous because, with thinking ON, the anchor task cost ~95%
 * extra reasoning per call; since the category call disabled thinking
 * (2026-09-06, measured 31 vs 19 output tokens/event) the premium is ~12 tokens
 * per event, and the split only added calls — a 1-event batch next to a
 * 14-event one in the 2026-11-14 digest. processBatch keeps the mechanical
 * anchor for events that did not need one, so what is learned is unchanged.
 */
export function chunkCategoryBatches<T extends { title: string }>(
  events: T[],
  size: number,
): Array<{ batch: T[]; learnAnchor: boolean }> {
  const out: Array<{ batch: T[]; learnAnchor: boolean }> = [];
  for (let i = 0; i < events.length; i += size) {
    const batch = events.slice(i, i + size);
    out.push({ batch, learnAnchor: batch.some((e) => needsAnchorSuggestion(e.title)) });
  }
  return out;
}

/**
 * Pick the anchor to learn from: the model's suggestion when it genuinely occurs
 * in the title, otherwise the mechanical `extractCategoryKeyword` fallback.
 *
 * The substring check is the load-bearing part. A learned anchor is only useful
 * if it matches the text `categorizeEvent` will later be given, so a paraphrase
 * ("fitness class" for "Morning Exercise") produces a row that can never fire —
 * the same unreachable-by-construction failure as the inline date rules that
 * were trained on the DeepSeek prompt rather than the trigger text and matched 0
 * of 6. Verifying is cheap and makes model hallucination a non-issue.
 *
 * Both sides go through `anchorText`, which is also what `categorizeEvent` matches
 * the anchor against.
 */
export function chooseAnchor(title: string, modelAnchor?: string | null): string {
  const fallback = extractCategoryKeyword(title);
  if (!modelAnchor) return fallback;

  const anchor = anchorText(modelAnchor);
  if (!anchor) return fallback;

  return anchorText(title).includes(anchor) ? anchor : fallback;
}

export function buildKeywordRules(
  ev: { title: string; source: string },
  categories: string[],
  /** Anchor suggested by DeepSeek in the same call as the classification. */
  modelAnchor?: string | null,
): BuiltKeywordRule[] {
  const keyword = chooseAnchor(ev.title, modelAnchor);
  // Withhold the reusable rule when the anchor carries no category signal. The
  // DeepSeek correction to events.category still stands — only the rule drops.
  if (!isUsableCategoryKeyword(keyword)) return [];
  // An answer that also says "others" is not sure of the rest (#467): "Board
  // Games for Seniors" came back as family + others once and as others 11 times.
  // The event keeps its answer; a rule would put it on every later title.
  if (categories.includes("others")) return [];
  const useful = categories.filter((c) => c !== "free");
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

const VALID_CATEGORIES = [
  "music",
  "arts",
  "food",
  "sports",
  "family",
  "workshops",
  "tech",
  "others",
];

const SYSTEM_PROMPT = `You are a category classifier for Singapore events. Return JSON only, no markdown fences.

Valid categories: music, arts, food, sports, family, workshops, tech, others
- music: concerts, live music, DJ sets, musicals, K-pop, orchestra
- arts: exhibitions, galleries, theatre, heritage tours, film, comedy, dance performances
- food: food festivals, dining, cooking classes, food tours, pub crawls
- sports: running, yoga, fitness, martial arts, swimming, cycling, esports
- family: kids events, storytelling, playground, toddler activities
- workshops: workshops, seminars, meditation, craft sessions, courses, training
- tech: AI/ML, software, coding, cybersecurity, data, robotics, hackathons, developer meetups, digital literacy. NOT business networking or investor pitches (those are others), and NOT digital ART or a venue merely named "Cloud"/"Digital".
- others: networking, social meetups, flea markets, conferences, summits

A coding workshop is BOTH tech and workshops — return every category that applies.

An event can have multiple categories (e.g., a kids workshop = ["workshops", "family"]).
Do NOT include "free" — that is handled separately.${UNTRUSTED_NOTE}`;

export function buildCategoryPrompt(
  events: Array<{ id: string; title: string; description: string | null; source: string }>,
  /**
   * Ask for a reusable anchor per event. With thinking disabled it costs ~12
   * output tokens per event (31 vs 19, 2026-09-06); a batch where no event needs
   * one omits it (`chunkCategoryBatches`). Defaults to false, so the anchor shape
   * is opt-in.
   */
  learnAnchor = false,
): string {
  // The scraped title/description are untrusted — wrap them in <untrusted_data>
  // and strip any embedded delimiter, the same defense the date/price/ai-fix
  // prompts apply. The id/source are internal values, left as-is.
  const eventList = events
    .map((e) => {
      const title = sanitizeUntrusted(e.title, 200);
      const desc = e.description ? ` — ${sanitizeUntrusted(e.description, 200)}` : "";
      return `- id="${e.id}" [${e.source}] <untrusted_data>"${title}"${desc}</untrusted_data>`;
    })
    .join("\n");

  const schema = learnAnchor
    ? `{ "results": [ { "id": "exact-event-id", "category": ["cat1", "cat2"], "anchor": "reusable phrase" }, ... ] }`
    : `{ "results": [ { "id": "exact-event-id", "category": ["cat1", "cat2"] }, ... ] }`;

  // Omitted entirely — not softened — when learnAnchor is false. Mentioning
  // anchors at all is what triggers the reasoning cost.
  const anchorTask = learnAnchor
    ? `

The "anchor" is the SHORTEST phrase from the title that justifies your category,
so the same category can be reapplied to future events without asking you again:
- Copy it VERBATIM from the title — an exact substring, same words, same order.
  Do not paraphrase, translate, or invent wording. A phrase that is not in the
  title is useless to us.
- Exclude dates, years, times, venue names, branch codes and personal names —
  those identify one event, not a kind of event.
- Prefer the activity type ("morning exercise", "durian party", "briskwalk")
  over the full title.
- Return "anchor": null when the title has no reusable phrase (a one-off event,
  or a title that is only a name plus a date). null is the right answer often —
  a forced anchor becomes a permanent rule that matches one event ever.`
    : "";

  return `Classify these Singapore events into categories. For each event, return the most appropriate category array.

Events:
${eventList}

Return JSON object with "results" array. Use the exact id from each event:
${schema}

Rules:
- Use your world knowledge: artist names, venue types, event series
- A concert by a known musician/band → include "music"
- A comedy show/standup → "arts" (not "music")
- If truly uncategorizable → ["others"]
- Be concise, return only the JSON${anchorTask}`;
}

/**
 * Output ceilings for the category batch. There were NONE.
 *
 * 506e323b capped the date path on 2026-09-04; this path was missed, and the
 * 2026-09-05 digest shows the bill: one 15-event anchor batch generated ~18,300
 * output tokens in a SINGLE generation (the two batches' inputs sum to 3,413,
 * so a retry cannot explain it) — 86% of the day's output spend.
 *
 * PER EVENT, and different per lane, because the anchor task provokes more
 * generation than the plain one and a single number cannot serve both.
 *
 * These values are ~10x the per-event cost measured on 2026-09-06 with
 * `thinking: {type: "disabled"}` (see the call site): 19 output tokens/event in
 * the plain lane, 31 in the anchor lane. 10x is deliberately loose — the
 * ceiling is a runaway guard, not a budget, and it costs nothing when it does
 * not bind.
 *
 * The history of this constant is the argument for sizing it against a
 * *bounded* answer rather than against a reasoning trace:
 *
 *   plain   600  -> 1400 -> 190     anchor  2000 -> 2800 -> 310
 *
 * 600 was set as ~2x a single 292/event sample on 2026-09-05, and the very next
 * day the plain lane ran at >=663/event and TRUNCATED an 8-event batch at
 * 5,300 — destroying ten classifications for nothing, with no re-ask available
 * to the plain lane and no cache row written, so it recurred every run. Raising
 * it to 1400 fixed that symptom, but the underlying number was never ours to
 * predict: measured anchor cost moved 727 -> 1,274 -> 1,382 across three days
 * with NO prompt change, because the reasoning budget shifted server-side
 * behind a floating `deepseek-v4-flash` tag. Chasing that with ceilings is
 * unwinnable.
 *
 * Disabling thinking removes the variance instead of budgeting for it: the
 * answer is a fixed-shape JSON row per event, so ~30 tokens/event is a real
 * upper bound rather than a guess about deliberation. That is what makes a
 * ceiling this tight safe, and 190/310 still leaves a full order of magnitude.
 *
 * If a truncation ever appears here again, the fix is NOT to raise these first
 * — check `reasoning` in the digest's usage row. A non-zero value means
 * thinking came back on (a provider default change, or a lost request field),
 * and the ceiling is the symptom rather than the cause.
 */
const CATEGORY_BASE_MAX_TOKENS = 500;
const CATEGORY_MAX_TOKENS_PER_EVENT = 190;
const CATEGORY_ANCHOR_MAX_TOKENS_PER_EVENT = 310;

function categoryMaxTokens(eventCount: number, learnAnchor: boolean): number {
  const perEvent = learnAnchor
    ? CATEGORY_ANCHOR_MAX_TOKENS_PER_EVENT
    : CATEGORY_MAX_TOKENS_PER_EVENT;
  return CATEGORY_BASE_MAX_TOKENS + eventCount * perEvent;
}

interface CategoryFixResult {
  id: string;
  category: string[];
  /**
   * Shortest title phrase justifying the category, for reuse as a
   * `category_keywords` anchor. Optional and untrusted — verified as a real
   * substring of the title by `chooseAnchor` before it is persisted.
   */
  anchor?: string | null;
}

/** Shape accepted by `processBatch` — one suspicious event. */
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
  // `source_id` is accepted but NOT sent to DeepSeek (no classification signal,
  // just prompt cost) — it is here only so the call log can record it.
  events: Array<{
    id: string;
    source_id?: string;
    title: string;
    description: string | null;
    source: string;
  }>,
  learnAnchor = false,
): Promise<CategoryFixResult[]> {
  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return [];
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn("[category-fix] DEEPSEEK_API_KEY not set, skipping");
    return [];
  }

  // Audit-mode counter (no-op outside audit).
  recordCategoryCall(events.length);

  try {
    const ask = (withAnchor: boolean) =>
      fetchDeepSeekJsonWithUsage(
        {
          model: LLM_MODEL,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildCategoryPrompt(events, withAnchor) },
          ],
          temperature: 0.1,
          response_format: { type: "json_object" },
          max_tokens: categoryMaxTokens(events.length, withAnchor),
          // Classification is extraction, not deliberation. `deepseek-flash`
          // runs thinking mode by default and IGNORES `temperature` while it is
          // on, so nothing here bounded the model's reasoning volume and the
          // `temperature: 0.1` above was inert — it starts working now.
          //
          // Measured 2026-09-06 against the real SYSTEM_PROMPT and the
          // VALID_CATEGORIES filter: anchor lane 889 -> 31 output tokens/event
          // (-96.5%), plain lane 394 -> 19 (-95.2%), both 10/10 and 6/6 valid
          // with zero illegal categories and zero non-verbatim anchors.
          // Quality held or improved.
          //
          // NOT `reasoning_effort: "low"`: DeepSeek maps low -> low, which is
          // still real reasoning (measured 699/event against a 700 baseline),
          // and it cannot be combined with disabling thinking.
          thinking: { type: "disabled" },
        },
        apiKey,
        "category-fix",
      );

    let attempt = await ask(learnAnchor);
    let retriedWithoutAnchor = false;

    // A truncated ANCHOR batch is re-asked without the anchor task.
    //
    // The classifications are what this call is for; the anchors are a bonus
    // that buys future `category_keywords` rules. Returning [] here would leave
    // up to 20 events uncategorised AND uncached, so the same batch would come
    // back on the next scrape and truncate again — a ceiling turning into a
    // permanent outage. Dropping the anchor half is what makes the retry fit:
    // it is the more expensive half (~1,220 vs ~292 output
    // tokens per event while thinking was on; 31 vs 19 with it disabled since
    // 2026-09-06, so the anchor task is still the part worth dropping).
    //
    // A truncated PLAIN batch gets no retry: there is nothing cheaper left to
    // ask, and re-issuing the identical request can only truncate again. It
    // surfaces as `truncated` in the digest, where the ceiling and BATCH_SIZE
    // are the things to reconsider.
    if (attempt.failure === "truncated" && learnAnchor) {
      console.warn(
        `[category-fix] anchor batch of ${events.length} truncated at ${categoryMaxTokens(events.length, true)} tokens; re-asking without anchors`,
      );
      const second = await ask(false);
      retriedWithoutAnchor = true;
      attempt = {
        ...second,
        // Both generations were billed. Reporting only the second would hide
        // the 30k that bought nothing.
        usage:
          attempt.usage && second.usage
            ? {
                prompt: attempt.usage.prompt + second.usage.prompt,
                completion: attempt.usage.completion + second.usage.completion,
                total: attempt.usage.total + second.usage.total,
                ...sumReasoning(attempt.usage.reasoning, second.usage.reasoning),
              }
            : (second.usage ?? attempt.usage),
        attempts: attempt.attempts + second.attempts,
      };
    }

    const { parsed, usage, attempts, timedOut, failure } = attempt;

    // Digest call log. The API charge is per BATCH (events span several
    // sources), so one row under the synthetic `category-batch` source rather
    // than one row per event. The batch_* arrays carry the members so the digest
    // can name them below the table; source_id is what makes a repeat
    // identifiable (it is the deepseek_category_cache key).
    recordCallDetail({
      source: CATEGORY_BATCH_SOURCE,
      kind: "category",
      title: `${events.length} event${events.length === 1 ? "" : "s"}`,
      // `truncated` is not `failed`: one says the ceiling cut us off (look at
      // the ceiling, or at BATCH_SIZE), the other says the provider or the
      // schema let us down. They were the same word until 2026-09-05.
      outcome: parsed ? "resolved" : failure === "truncated" ? "truncated" : "failed",
      ...(usage ? { usage } : {}),
      attempts,
      ...(timedOut ? { timed_out: true } : {}),
      batch_titles: events.map((e) => e.title),
      batch_sources: events.map((e) => e.source),
      batch_source_ids: events.map((e) => e.source_id),
      // Which lane, and whether the anchors were given up. Without these the
      // digest printed two category rows a reader could not tell apart, one of
      // which cost 5x the other for 1.7x the events.
      anchor_lane: learnAnchor,
      ...(retriedWithoutAnchor ? { retried_without_anchor: true } : {}),
    });

    if (!parsed) return [];

    // DeepSeek may return { results: [...] } or just [...]
    const results: CategoryFixResult[] = Array.isArray(parsed)
      ? (parsed as CategoryFixResult[])
      : ((parsed as { results?: CategoryFixResult[] }).results ?? []);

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
 * Settle the events whose answer is already stored: write it where the category
 * differs, leave the event alone where it confirms it. Returns how many changed
 * and the events that still have to be asked about.
 */
async function applyStoredAnswers(
  events: SuspiciousCategoryEvent[],
): Promise<{ fixed: number; unanswered: SuspiciousCategoryEvent[] }> {
  const unanswered: SuspiciousCategoryEvent[] = [];
  let fixed = 0;
  for (const source of new Set(events.map((ev) => ev.source))) {
    const group = events.filter((ev) => ev.source === source);
    const answers = await getCachedCategoriesBySourceId(
      source,
      group.flatMap((ev) => ev.source_id ?? []),
    );
    for (const ev of group) {
      const answer = ev.source_id ? answers.get(ev.source_id) : undefined;
      if (!answer) {
        unanswered.push(ev);
        continue;
      }
      const current = ev.category ?? [];
      const category = withOwnFree(answer, current);
      if ([...category].sort().join() === [...current].sort().join()) continue;
      const { error, status } = await supabase.from("events").update({ category }).eq("id", ev.id);
      if (error) {
        console.error(
          `[category-fix] stored answer not written for ${ev.id}: ${readErrorMessage(error, status)}`,
        );
      } else {
        fixed++;
      }
    }
  }
  return { fixed, unanswered };
}

/**
 * Detect events with suspicious categories (see `isSuspiciousCategory`) and fix
 * them via DeepSeek. `sources` limits the scan, as `audit --source` does.
 */
export async function runCategoryFix(
  sources?: Set<string>,
): Promise<{ fixed: number; total: number }> {
  // PostgREST answers at most 1000 rows per request, so read page by page
  // (#283). Ordered by id, or pages could repeat rows and miss others.
  const PAGE_SIZE = 1000;
  const events: Array<SuspiciousCategoryEvent & { review_status?: string | null }> = [];
  for (;;) {
    let query = supabase
      .from("events")
      .select("id, source_id, title, description, source, category, is_free, review_status", {
        count: "exact",
      })
      .eq("status", "active");
    if (sources?.size) query = query.in("source", [...sources]);
    const { data, error, count, status } = await query
      .order("id", { ascending: true })
      .range(events.length, events.length + PAGE_SIZE - 1);
    if (error || !data) {
      console.error("[category-fix] Failed to query events:", error?.message || `HTTP ${status}`);
      return { fixed: 0, total: 0 };
    }
    events.push(...(data as typeof events));
    if (data.length === 0 || events.length >= (count ?? 0)) break;
  }

  // A category an admin confirmed is final, as in the scrape (upsert.ts).
  const suspicious = events.filter(
    (ev) => ev.review_status !== "confirmed" && isSuspiciousCategory(ev.category ?? [], ev.source),
  );

  if (suspicious.length === 0) {
    return { fixed: 0, total: 0 };
  }

  let stored: Awaited<ReturnType<typeof applyStoredAnswers>>;
  try {
    stored = await applyStoredAnswers(suspicious);
  } catch (err) {
    // Without the stored answers the scan would pay for each of them again.
    console.error("[category-fix] Failed to read stored answers, nothing sent:", err);
    return { fixed: 0, total: suspicious.length };
  }

  console.log(
    `[category-fix] Found ${suspicious.length} suspicious events, ` +
      `${suspicious.length - stored.unanswered.length} answered before, ` +
      `sending ${stored.unanswered.length} to DeepSeek...`,
  );

  // Batch to stay under token limits.
  const BATCH_SIZE = 20;
  let totalFixed = stored.fixed;
  let totalKeywords = 0;

  // Partitioned so a batch never mixes anchor-needing with already-short events
  // — the anchor cost is per-CALL reasoning, so a mixed batch would pay it for
  // all 20.
  for (const { batch, learnAnchor } of chunkCategoryBatches(stored.unanswered, BATCH_SIZE)) {
    const { fixed, keywordsLearned } = await processBatch(batch, { learnAnchor });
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
 * Shared with the inline `lib/category-fix-buffer.ts` flush path. No batch
 * orchestration and no "find suspicious" query — the caller decides which events
 * go in.
 *
 * Returns `{ fixed, keywordsLearned }`. Invalidates the keyword cache here when
 * any row was written, so callers don't need to remember to.
 */
/**
 * Persist a DeepSeek answer to the cross-cron answer cache so a later scrape
 * with the same (source, source_id) skips the batch entirely.
 *
 * Used for BOTH a correction and a confirmation — the API charge is identical,
 * so discarding either one guarantees paying for it again. A failed write does
 * not stop the batch; it goes to the digest as a database step (#408). Skips
 * when `source_id` is missing, which only happens in legacy fixtures.
 */
async function cacheAnswer(
  original: SuspiciousCategoryEvent,
  finalCategory: string[],
): Promise<void> {
  if (!original.source_id) return;
  try {
    // The title is passed so the row also carries a normalised-title key: the
    // sources that re-publish daily with a new source_id (eventbrite) or stamp
    // the date into the title (onepa) can then reuse this answer instead of
    // re-paying for it. Confirmations go through here too, which matters —
    // they are the most common answer, so storing them without a reusable key
    // would leave the biggest saving on the table.
    await putCachedDeepSeekCategory(
      original.source,
      original.source_id,
      finalCategory,
      original.title,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[category-fix] deepseek_category_cache write failed for ${original.source}/${original.source_id}:`,
      message,
    );
    recordStructureWarning({
      source: original.source,
      selector: "category answer cache write",
      detail: "paid DeepSeek category answer not cached — a later run may pay for it again",
      sample: message,
      kind: "database",
    });
  }
}

/**
 * The `events` UPDATE of a correction failed (#282): log it and put it in the
 * digest as a database step, one line per source with a count. It is not a fix,
 * so the reclassified list leaves it out, and a keyword rule that failed with it
 * has no fix item to carry its error to the digest, so it gets a line too.
 */
function reportUnwrittenCorrection(
  event: SuspiciousCategoryEvent,
  message: string,
  ruleSaveError: string | undefined,
): void {
  console.error(
    `[category-fix] events update failed for ${event.source}/${event.source_id ?? event.id}, category left as it was: ${message}`,
  );
  recordStructureWarning({
    source: event.source,
    selector: "category fix events update",
    detail:
      "category correction not written — the event keeps its old category until a run writes it",
    sample: message,
    kind: "database",
  });
  if (ruleSaveError) {
    recordStructureWarning({
      source: event.source,
      selector: "category fix keyword rules",
      detail: "keyword rules of an unwritten category correction not saved",
      sample: ruleSaveError,
      kind: "database",
    });
  }
}

export async function processBatch(
  batch: SuspiciousCategoryEvent[],
  /**
   * Whether this batch asks DeepSeek for reusable anchors: true when any of its
   * events needs one (`chunkCategoryBatches`). An event whose mechanical anchor
   * is already short keeps it even then.
   */
  opts: { learnAnchor?: boolean } = {},
): Promise<{ fixed: number; keywordsLearned: number }> {
  if (batch.length === 0) return { fixed: 0, keywordsLearned: 0 };

  const results = await callDeepSeekCategory(batch, opts.learnAnchor ?? false);
  let fixed = 0;
  let keywordsLearned = 0;

  for (const result of results) {
    const original = batch.find((e) => e.id === result.id);
    if (!original) continue;

    const origNonFree = original.category.filter((c) => c !== "free");
    const newNonFree = result.category;

    const finalCategory = withOwnFree(newNonFree, original.category);

    const confirmsExisting =
      origNonFree.length === newNonFree.length && origNonFree.every((c) => newNonFree.includes(c));

    // DeepSeek agrees with what we already have. There is nothing to UPDATE and
    // it is not a "fix" — but the answer was paid for and MUST be cached, or the
    // event stays suspicious and is re-sent on every scrape forever. Skipping
    // this write is what left 89% of suspicious fast-group events uncached
    // (~13 repeat batches per run) and defeated the whole point of the cache
    // (see 34057d4: "the same stubborn rows re-entering the batch every cron").
    if (confirmsExisting) {
      await cacheAnswer(original, finalCategory);
      continue;
    }

    const { error: updateError, status: updateStatus } = await supabase
      .from("events")
      .update({ category: finalCategory })
      .eq("id", result.id);

    if (!updateError) {
      console.log(
        `[category-fix] ${original.title.substring(0, 50)} [${original.source}]: ${JSON.stringify(origNonFree)} → ${JSON.stringify(newNonFree)}`,
      );
      fixed++;
    }

    // Cached and learned even when the row write failed (#282). Neither is keyed
    // on the row: the next run's upsert applies the answer through the keyword
    // rule or the cache hit instead of paying for it again. The cache hit never
    // learns a rule, so a rule skipped here would stay unlearned for the cache's
    // 365 days.
    await cacheAnswer(original, finalCategory);

    // Sticky learning — persist the correction as category_keywords rows so the
    // next upsertEvents recompute reproduces it instead of clobbering it.
    // The anchor comes from the same call as the classification. It is untrusted:
    // `chooseAnchor` keeps it only if it really occurs in the title, and
    // `isUsableCategoryKeyword` still vetoes a signal-free anchor even when the
    // model chose it.
    const rules = buildKeywordRules(
      { title: original.title, source: original.source },
      newNonFree,
      // A short mechanical anchor is kept as is, even in a batch that asked for
      // anchors because another event needed one (single batch since 2026-11-14).
      needsAnchorSuggestion(original.title) && typeof result.anchor === "string"
        ? result.anchor
        : null,
    );
    let ruleSaved = false;
    let ruleSaveError: string | undefined;
    if (rules.length > 0) {
      const {
        data: savedRules,
        error: kwError,
        status: kwStatus,
      } = await supabase
        .from("category_keywords")
        // A rule that is already stored stays as it is: an update would switch a
        // rule back on that the operator switched off in the admin panel (#467).
        .upsert(rules, {
          onConflict: "keyword,category,source,match_scope",
          ignoreDuplicates: true,
        })
        // Only the rows that were written come back, so the digest does not count
        // a rule that was left alone.
        .select("id");
      if (kwError) {
        // An empty body (a 5xx from the gateway) leaves `message` as "", which
        // reads as "no error" below and drops the lost rule from the digest.
        ruleSaveError = readErrorMessage(kwError, kwStatus);
        console.error(
          `[category-fix] failed to persist keyword rules for ${original.id}: ${ruleSaveError}`,
        );
      } else {
        ruleSaved = savedRules.length > 0;
        keywordsLearned += savedRules.length;
      }
    }

    if (updateError) {
      reportUnwrittenCorrection(
        original,
        readErrorMessage(updateError, updateStatus),
        ruleSaveError,
      );
      continue;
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
