/**
 * Cron-time + audit-time occurrence backfill.
 *
 * For events flagged is_recurring=true but with no event_occurrences
 * rows, send their raw_date_text to DeepSeek (one event per call) and
 * upsert the resulting single occurrence as a backstop.
 *
 * Extracted from index.ts so audit.ts can call it without importing
 * index.ts (whose top-level block would schedule cron jobs).
 */
import { supabase } from "./supabase.js";
import { upsertOccurrences } from "./upsert.js";

function isDeepSeekSkipped(): boolean {
  return process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true";
}

export async function runOccurrenceGenerationCron(): Promise<{
  filled: number;
  skipped: number;
}> {
  console.log("\n[occurrence-gen] Running occurrence generation for unfilled recurring events...");

  const { data: events } = await supabase
    .from("events")
    .select("id, title, raw_date_text, start_time, end_time, recurrence_pattern, source")
    .eq("is_recurring", true)
    .eq("status", "active");

  if (!events || events.length === 0) {
    console.log("[occurrence-gen] No recurring events to process");
    return { filled: 0, skipped: 0 };
  }

  let filled = 0;
  let skipped = 0;
  for (const event of events) {
    const { count } = await supabase
      .from("event_occurrences")
      .select("id", { count: "exact", head: true })
      .eq("event_id", event.id);

    if (count && count > 0) {
      skipped++;
      continue;
    }

    if (process.env.DEEPSEEK_API_KEY && !isDeepSeekSkipped() && event.raw_date_text) {
      try {
        const { callDeepSeek } = await import("./deepseek.js");
        const result = await callDeepSeek(event.source, event.raw_date_text);
        if (result && result.confidence >= 80 && result.extracted.start_date) {
          await upsertOccurrences(event.id, [
            {
              date: result.extracted.start_date,
              start_time: result.extracted.start_time ?? null,
              end_time: result.extracted.end_time ?? null,
            },
          ]);
          filled++;
        }
      } catch {
        // swallow DeepSeek errors per event so one failure doesn't break the loop
      }
    }
  }

  console.log(`[occurrence-gen] ${filled} filled via DeepSeek, ${skipped} already had occurrences`);
  return { filled, skipped };
}
