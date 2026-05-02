import { supabase } from "./supabase.js";

export interface RuleCount {
  total: number;
  sources: number;
}

/**
 * Count active rows in `date_format_rules` and the distinct sources covering
 * them. Used by the scrape-digest pipeline as a regression metric — a healthy
 * run should have monotonically non-decreasing `total` over time.
 */
export async function getActiveRuleCount(): Promise<RuleCount> {
  const { data } = await supabase.from("date_format_rules").select("source").eq("is_active", true);

  const rows = (data ?? []) as { source: string }[];
  const sources = new Set(rows.map((r) => r.source));
  return { total: rows.length, sources: sources.size };
}
