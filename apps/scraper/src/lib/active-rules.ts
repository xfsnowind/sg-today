import { readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "./supabase.js";

/** The count, or why it could not be read: a failed read is not 0 rules. */
export type RuleCount = { total: number; sources: number } | { readError: string };

// 1000 matches the default `db-max-rows`, so today's table (tens of rules) is
// one request.
const PAGE_SIZE = 1000;

/**
 * Count active rows in `date_format_rules` and the distinct sources covering
 * them. Used by the scrape-digest pipeline as a regression metric — a healthy
 * run should have monotonically non-decreasing `total` over time.
 *
 * supabase-js answers a failed query with `{ data: null, error }`. Reading only
 * `data` turned a failed read into 0 rules across 0 sources, a fall in the
 * baseline that never happened (#275), so the error is returned instead. An
 * empty body (a gateway 504) gives `message: ""`, so the status names it (#238).
 *
 * PostgREST clamps every response at `db-max-rows` (1000) without an error, so
 * one unpaged read stopped `total` at 1000 and dropped a source whose rules all
 * sat past the clamp (#343). The read pages until the exact `count`, advancing
 * by rows received, and orders on the unique `id` so OFFSET pages neither
 * repeat nor skip rows. A failed page fails the whole count: a partial one is
 * a fall in the baseline that never happened.
 */
export async function getActiveRuleCount(): Promise<RuleCount> {
  const sources: string[] = [];
  for (;;) {
    const { data, error, status, count } = await supabase
      .from("date_format_rules")
      .select("source", { count: "exact" })
      .eq("is_active", true)
      .order("id")
      .range(sources.length, sources.length + PAGE_SIZE - 1);
    if (error) {
      const readError = readErrorMessage(error, status);
      console.error(`[active-rules] date_format_rules could not be read: ${readError}`);
      return { readError };
    }

    const batch = (data ?? []) as { source: string }[];
    sources.push(...batch.map((r) => r.source));
    if (batch.length === 0) break;
    if (count != null && sources.length >= count) break;
    if (count == null && batch.length < PAGE_SIZE) break;
  }

  return { total: sources.length, sources: new Set(sources).size };
}
