import { fetchAllPages, MAX_ROWS_PER_READ, readErrorMessage } from "@sg-today/supabase-client";
import { supabase } from "../store/supabase.js";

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
 *
 * PostgREST clamps every response at `db-max-rows` (1000) without an error, so
 * one unpaged read stopped `total` at 1000 and dropped a source whose rules all
 * sat past the clamp (#343). A failed page fails the whole count: a partial one
 * is a fall in the baseline that never happened.
 */
export async function getActiveRuleCount(): Promise<RuleCount> {
  try {
    const { rows } = await fetchAllPages(
      async (offset, pageSize) => {
        const { data, error, status, count } = await supabase
          .from("date_format_rules")
          .select("source", { count: "exact" })
          .eq("is_active", true)
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(readErrorMessage(error, status));
        return { rows: (data ?? []) as { source: string }[], total: count };
      },
      MAX_ROWS_PER_READ,
      Infinity,
    );
    return { total: rows.length, sources: new Set(rows.map((r) => r.source)).size };
  } catch (err) {
    const readError = err instanceof Error ? err.message : String(err);
    console.error(`[active-rules] date_format_rules could not be read: ${readError}`);
    return { readError };
  }
}
