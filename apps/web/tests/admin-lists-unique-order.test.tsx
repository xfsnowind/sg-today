/**
 * #466: the admin lists read their tables in pages of 1,000. Nearly all rules
 * tie on source and priority, and an upsert batch shares its created_at. Rows
 * that tie have no order that holds between two requests, so without a unique
 * sort key some rows came back twice and as many were missing.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("@/lib/supabase", () => ({ getSupabase: () => db.client }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";
import AdminRulesPage from "@/app/admin/rules/page";

afterEach(cleanup);

// 1,500 rules, the first 1,000 of them active. A second page that repeats rows
// of the first one repeats active rules, so the header counts too many.
const rules = Array.from({ length: 1500 }, (_, id) => ({
  id,
  source: "sistic",
  priority: 5,
  is_active: id < 1000,
  auto_generated: false,
  keyword: `keyword-${id}`,
  category: "arts",
  match_scope: "title",
  format_name: `format-${id}`,
  pattern_name: `pattern-${id}`,
  regex_pattern: "\\\\d+",
  extract_logic: "return null;",
  description: null,
  example_text: null,
  example_output: null,
  notes: null,
  last_used_at: null,
  created_at: "2026-04-15T08:00:00Z",
  updated_at: "2026-04-15T08:00:00Z",
}));

describe("an admin rule list counts each rule once", () => {
  it.each([
    ["category_keywords", AdminCategoryKeywordsPage],
    ["price_patterns", AdminPricePatternsPage],
    ["date_format_rules", AdminRulesPage],
  ])("%s", async (table, Page) => {
    db.reset({ [table]: rules });
    render(<Page />);
    expect(await screen.findByText(/1500 total · 1000 active · 500 inactive/)).toBeInTheDocument();
  });
});
