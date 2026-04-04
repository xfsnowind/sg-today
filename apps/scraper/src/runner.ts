import { supabase } from "./lib/supabase.js";

export type ScraperFn = () => Promise<{ found: number; created: number; updated: number }>;

export async function runScraper(source: string, fn: ScraperFn): Promise<void> {
  console.log(`[${source}] Starting...`);

  const { data: run } = await supabase
    .from("scraper_runs")
    .insert({ source, started_at: new Date().toISOString(), status: "running" })
    .select("id")
    .single();

  try {
    const result = await fn();
    console.log(
      `[${source}] Done: ${result.found} found, ${result.created} created, ${result.updated} updated`,
    );

    if (run) {
      await supabase
        .from("scraper_runs")
        .update({
          finished_at: new Date().toISOString(),
          events_found: result.found,
          events_created: result.created,
          events_updated: result.updated,
          status: "success",
        })
        .eq("id", run.id);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[${source}] Failed: ${msg}`);

    if (run) {
      await supabase
        .from("scraper_runs")
        .update({
          finished_at: new Date().toISOString(),
          status: "failed",
          error_message: msg,
        })
        .eq("id", run.id);
    }
  }
}
