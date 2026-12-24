"use client";

export const runtime = "edge";

import { Pager, PageSizeSelect } from "../pager";
import { type LearnedRule, RuleListPage, RuleTag } from "../rule-list-page";

interface CategoryKeyword extends LearnedRule {
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
  source_event_count: number;
  last_used_at: string | null;
  created_at: string;
}

export default function AdminCategoryKeywordsPage() {
  return (
    <RuleListPage<CategoryKeyword>
      table="category_keywords"
      route="category-keywords"
      title="Category Keywords"
      noun={{ one: "keyword rule", many: "category keywords" }}
      sourceOf={(rule) => rule.source ?? "(any)"}
      nameOf={(rule) => rule.keyword}
      rowAttr={(rule) => ({ "data-rule-keyword": rule.keyword })}
      renderTags={(rule) => (
        <>
          <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
            → {rule.category}
          </span>
          <RuleTag>P{rule.priority}</RuleTag>
          <RuleTag>{rule.match_scope}</RuleTag>
        </>
      )}
      renderBody={(rule) => <KeywordUse rule={rule} />}
      pager={{
        renderNav: (props) => <Pager {...props} />,
        renderPageSize: (props) => <PageSizeSelect {...props} label="Keywords per page" />,
      }}
    />
  );
}

/**
 * What the keyword has done so far. The date it was added tells a dead keyword
 * from one learned this morning: both are "never used", and only one should go.
 */
function KeywordUse({ rule }: { rule: CategoryKeyword }) {
  return (
    <p className="text-xs text-[var(--color-text-muted)]">
      {rule.source_event_count} event
      {rule.source_event_count === 1 ? "" : "s"} backed · added{" "}
      {new Date(rule.created_at).toLocaleDateString()} ·{" "}
      {rule.last_used_at ? (
        <>last used {new Date(rule.last_used_at).toLocaleDateString()}</>
      ) : (
        <span className="text-amber-700">never used</span>
      )}
    </p>
  );
}
