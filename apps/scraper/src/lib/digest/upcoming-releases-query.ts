/**
 * The database read behind the digest's upcoming-releases section (#61).
 *
 * 🚨 SEPARATE FROM `upcoming-releases.ts` on purpose. That module is imported
 * by the renderers, and `lib/store/supabase.ts` throws at IMPORT time when the
 * service-role env vars are missing — so co-locating the query broke every
 * existing email test at module load. Renderers stay pure; only the
 * orchestrator imports this.
 */
import { readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "../store/supabase.js";
import {
  UPCOMING_RELEASE_DAYS,
  type UpcomingRelease,
  type UpcomingReleases,
} from "./upcoming-releases.js";

/**
 * Read the releases opening within the window, soonest first.
 *
 * Never throws: this is a section of a report ABOUT failures, so it must not be
 * the reason the report fails to send. The section says what went wrong (#825).
 */
export async function fetchUpcomingReleases(now: Date): Promise<UpcomingReleases> {
  const until = new Date(now.getTime() + UPCOMING_RELEASE_DAYS * 86_400_000);
  try {
    const { data, error, status } = await supabase
      .from("events")
      .select("title, source, on_sale_at, on_sale_tiers")
      .not("on_sale_at", "is", null)
      // Strictly greater than now: a release that already happened is not
      // upcoming, and the badge/filter draw the same line.
      .gt("on_sale_at", now.toISOString())
      .lte("on_sale_at", until.toISOString())
      .order("on_sale_at", { ascending: true });
    if (error) return unread(readErrorMessage(error, status));
    // supabase-js reports an answer without a body as neither rows nor an error.
    return (data as UpcomingRelease[] | null) ?? unread(`HTTP ${status} without rows`);
  } catch (err) {
    return unread(err instanceof Error ? err.message : String(err));
  }
}

function unread(readError: string): UpcomingReleases {
  console.error(`[digest] the upcoming ticket releases could not be read: ${readError}`);
  return { readError };
}
