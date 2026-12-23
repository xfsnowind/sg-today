/**
 * The database read behind the digest's upcoming-releases section (#61).
 *
 * 🚨 SEPARATE FROM `upcoming-releases.ts` on purpose. That module is imported
 * by the renderers, and `lib/store/supabase.ts` throws at IMPORT time when the
 * service-role env vars are missing — so co-locating the query broke every
 * existing email test at module load. Renderers stay pure; only the
 * orchestrator imports this.
 */
import { supabase } from "../store/supabase.js";
import { UPCOMING_RELEASE_DAYS, type UpcomingRelease } from "./upcoming-releases.js";

/**
 * Read the releases opening within the window, soonest first.
 *
 * Returns `[]` on ANY failure rather than throwing. This is a section of a
 * report ABOUT failures; it must not be the reason the report fails to send.
 * The `try` also covers the column not being deployed — this reads
 * `on_sale_tiers`, added in a migration that may not have run yet, and
 * PostgREST rejects the whole request for an unknown column.
 */
export async function fetchUpcomingReleases(now: Date): Promise<UpcomingRelease[]> {
  const until = new Date(now.getTime() + UPCOMING_RELEASE_DAYS * 86_400_000);
  try {
    const { data, error } = await supabase
      .from("events")
      .select("title, source, on_sale_at, on_sale_tiers")
      .not("on_sale_at", "is", null)
      // Strictly greater than now: a release that already happened is not
      // upcoming, and the badge/filter draw the same line.
      .gt("on_sale_at", now.toISOString())
      .lte("on_sale_at", until.toISOString())
      .order("on_sale_at", { ascending: true });

    if (error) {
      console.warn(`[digest] upcoming-releases query failed: ${error.message}`);
      return [];
    }
    return (data ?? []) as UpcomingRelease[];
  } catch (err) {
    console.warn(
      `[digest] upcoming-releases unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}
