import { supabase } from "./supabase.js";
import { recordCategoryCall } from "./deepseek-stats.js";

const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";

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
Do NOT include "free" — that is handled separately.`;

function buildCategoryPrompt(
  events: Array<{ id: string; title: string; description: string | null; source: string }>,
): string {
  const eventList = events
    .map(
      (e) =>
        `- id="${e.id}" [${e.source}] "${e.title}"${e.description ? ` — ${e.description.substring(0, 200)}` : ""}`,
    )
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
    const res = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildCategoryPrompt(events) },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      console.error(`[category-fix] HTTP ${res.status}`);
      return [];
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return [];

    const parsed = JSON.parse(content);
    // DeepSeek may return { results: [...] } or just [...]
    const results: CategoryFixResult[] = Array.isArray(parsed) ? parsed : (parsed.results ?? []);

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

  const suspicious = events.filter((ev) => {
    const cats: string[] = ev.category ?? [];
    const nonFree = cats.filter((c: string) => c !== "free");

    // Signal 1: "others" is the only real category
    if (nonFree.length === 1 && nonFree[0] === "others") return true;

    // Signal 2: sistic/sportshub with only "arts" (no "music")
    if (
      (ev.source === "sistic" || ev.source === "sportshub") &&
      nonFree.length === 1 &&
      nonFree[0] === "arts"
    ) {
      return true;
    }

    return false;
  });

  if (suspicious.length === 0) {
    return { fixed: 0, total: 0 };
  }

  console.log(
    `[category-fix] Found ${suspicious.length} suspicious events, sending to DeepSeek...`,
  );

  // Process in batches of 20 to avoid token limits
  const BATCH_SIZE = 20;
  let totalFixed = 0;

  for (let i = 0; i < suspicious.length; i += BATCH_SIZE) {
    const batch = suspicious.slice(i, i + BATCH_SIZE);
    const results = await callDeepSeekCategory(batch);

    // Update DB for events where DeepSeek returned a different category
    for (const result of results) {
      const original = batch.find((e) => e.id === result.id);
      if (!original) continue;

      const origNonFree = (original.category as string[]).filter((c: string) => c !== "free");
      const newNonFree = result.category;

      // Skip if DeepSeek returned the same categories
      if (
        origNonFree.length === newNonFree.length &&
        origNonFree.every((c: string) => newNonFree.includes(c))
      ) {
        continue;
      }

      // Preserve "free" status from original
      const hasFree = (original.category as string[]).includes("free");
      const finalCategory = hasFree ? [...newNonFree, "free"] : newNonFree;

      const { error: updateError } = await supabase
        .from("events")
        .update({ category: finalCategory })
        .eq("id", result.id);

      if (!updateError) {
        console.log(
          `[category-fix] ${original.title.substring(0, 50)} [${original.source}]: ${JSON.stringify(origNonFree)} → ${JSON.stringify(newNonFree)}`,
        );
        totalFixed++;
      }
    }
  }

  console.log(`[category-fix] Done: ${totalFixed} categories updated`);
  return { fixed: totalFixed, total: suspicious.length };
}
