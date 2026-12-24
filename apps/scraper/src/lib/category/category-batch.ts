/**
 * One DeepSeek call that classifies a batch of suspicious events: the prompt,
 * the call, and what an answer writes (the event's category, the answer cache,
 * the learned keyword rules, the digest).
 */
import { readErrorMessage } from "@sg-today/supabase-client";
import { CATEGORY_IDS, type CategoryId } from "@sg-today/types";
import { supabase } from "../store/supabase.js";
import { askDeepSeek, type DeepSeekCallSpec } from "../deepseek/deepseek-call.js";
import { CATEGORY_BATCH_SOURCE, recordCategoryCall } from "../deepseek/deepseek-stats.js";
import { putCachedDeepSeekCategory } from "../deepseek/deepseek-category-cache.js";
import { clearCategoryKeywordCache } from "./category-keyword-cache.js";
import { sanitizeUntrusted, UNTRUSTED_NOTE } from "../deepseek/deepseek.js";
import { recordCategoryFix } from "../autofix/autofix-buffer.js";
import { buildKeywordRules, needsAnchorSuggestion } from "./category-anchor.js";
import { withOwnFree } from "./categorize.js";
import { recordStructureWarning } from "../health/structure-warnings.js";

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
 * `thinking: {type: "disabled"}` (see `CATEGORY_SPEC`): 19 output tokens/event in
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
  category: CategoryId[];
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

/** One batch, and whether to ask for reusable anchors with the categories. */
interface CategoryQuestion {
  events: SuspiciousCategoryEvent[];
  learnAnchor: boolean;
}

const CATEGORY_SPEC: DeepSeekCallSpec<CategoryQuestion, CategoryFixResult[]> = {
  kind: "category",
  tag: "category-fix",
  system: SYSTEM_PROMPT,
  prompt: ({ events, learnAnchor }) => buildCategoryPrompt(events, learnAnchor),
  maxTokens: ({ events, learnAnchor }) => categoryMaxTokens(events.length, learnAnchor),
  // Classification is extraction, not deliberation. `deepseek-flash` runs
  // thinking mode by default and IGNORES `temperature` while it is on, so
  // nothing bounded the model's reasoning volume and the 0.1 every call sends
  // was inert.
  //
  // Measured 2026-09-06 against the real SYSTEM_PROMPT and the CATEGORY_IDS
  // filter: anchor lane 889 -> 31 output tokens/event (-96.5%), plain lane
  // 394 -> 19 (-95.2%), both 10/10 and 6/6 valid with zero illegal categories
  // and zero non-verbatim anchors. Quality held or improved.
  //
  // NOT `reasoning_effort: "low"`: DeepSeek maps low -> low, which is still
  // real reasoning (measured 699/event against a 700 baseline), and it cannot
  // be combined with disabling thinking.
  thinking: "off",
  count: ({ events }) => recordCategoryCall(events.length),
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
  onTruncated: ({ events, learnAnchor }) =>
    learnAnchor
      ? {
          question: { events, learnAnchor: false },
          warning: `anchor batch of ${events.length} truncated at ${categoryMaxTokens(events.length, true)} tokens; re-asking without anchors`,
          record: { retried_without_anchor: true },
        }
      : null,
  // DeepSeek may return { results: [...] } or just [...]
  parse: ({ parsed }) => {
    const results = Array.isArray(parsed)
      ? parsed
      : (parsed as { results?: unknown } | null)?.results;
    if (Array.isArray(results)) return results as CategoryFixResult[];
    if (parsed) {
      console.warn(
        `[category-fix] answer without a list of results, treated as no answer: ${JSON.stringify(parsed).slice(0, 500)}`,
      );
    }
    return null;
  },
  // `truncated` is not `failed`: one says the ceiling cut us off (look at the
  // ceiling, or at BATCH_SIZE), the other says the provider or the schema let
  // us down. They were the same word until 2026-09-05.
  outcome: (answer, failure) =>
    answer !== null ? "resolved" : failure === "truncated" ? "truncated" : "failed",
  // The API charge is per BATCH (events span several sources), so one row under
  // the synthetic `category-batch` source rather than one row per event. The
  // batch_* arrays carry the members so the digest can name them below the
  // table; source_id is what makes a repeat identifiable (it is the
  // deepseek_category_cache key, and it is NOT sent to DeepSeek).
  record: ({ events, learnAnchor }) => ({
    source: CATEGORY_BATCH_SOURCE,
    title: `${events.length} event${events.length === 1 ? "" : "s"}`,
    batch_titles: events.map((e) => e.title),
    batch_sources: events.map((e) => e.source),
    batch_source_ids: events.map((e) => e.source_id),
    // Which lane. Without it the digest printed two category rows a reader could
    // not tell apart, one of which cost 5x the other for 1.7x the events.
    anchor_lane: learnAnchor,
  }),
};

async function callDeepSeekCategory(question: CategoryQuestion): Promise<CategoryFixResult[]> {
  try {
    const { response: results } = await askDeepSeek(CATEGORY_SPEC, question);
    if (results === null) return [];

    const valid = results.filter(
      (r) =>
        // `?.`: a null entry must not cost the other events of the batch theirs.
        r?.id &&
        Array.isArray(r.category) &&
        r.category.length > 0 &&
        r.category.every((c: string) => (CATEGORY_IDS as readonly string[]).includes(c)),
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

/**
 * Send one batch (≤ 20 events) to DeepSeek and persist the corrections.
 *
 * Shared with the inline `lib/category/category-fix-buffer.ts` flush path. No batch
 * orchestration and no "find suspicious" query — the caller decides which events
 * go in.
 *
 * Returns `{ fixed, keywordsLearned }`. Invalidates the keyword cache here when
 * any row was written, so callers don't need to remember to.
 */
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

  const results = await callDeepSeekCategory({
    events: batch,
    learnAnchor: opts.learnAnchor ?? false,
  });
  let fixed = 0;
  let keywordsLearned = 0;

  for (const result of results) {
    const original = batch.find((e) => e.id === result.id);
    if (!original) continue;

    const origNonFree = original.category.filter((c) => c !== "free");
    const newNonFree = result.category;

    const finalCategory = withOwnFree(newNonFree, original.category);

    const confirmsExisting =
      origNonFree.length === newNonFree.length &&
      origNonFree.every((c) => (newNonFree as string[]).includes(c));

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
