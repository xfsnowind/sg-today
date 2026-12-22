import { supabase } from "./supabase.js";

/** The count, or why it could not be read: a failed read is not 0 rules. */
export type RuleCount = { total: number; sources: number } | { readError: string };

/**
 * Count active rows in `date_format_rules` and the distinct sources covering
 * them. Used by the scrape-digest pipeline as a regression metric — a healthy
 * run should have monotonically non-decreasing `total` over time.
 *
 * supabase-js answers a failed query with `{ data: null, error }`. Reading only
 * `data` turned a failed read into 0 rules across 0 sources, a fall in the
 * baseline that never happened (#275), so the error is returned instead. An
 * empty body (a gateway 504) gives `message: ""`, so the status names it (#238).
 */
export async function getActiveRuleCount(): Promise<RuleCount> {
  const { data, error, status } = await supabase
    .from("date_format_rules")
    .select("source")
    .eq("is_active", true);
  if (error) {
    const readError = error.message || `HTTP ${status}`;
    console.error(`[active-rules] date_format_rules could not be read: ${readError}`);
    return { readError };
  }

  const rows = (data ?? []) as { source: string }[];
  const sources = new Set(rows.map((r) => r.source));
  return { total: rows.length, sources: sources.size };
}
