"use client";

export const runtime = "edge";

import type { DateFormatRule } from "@sg-today/types";
import { RegexRuleBody } from "../regex-rule-body";
import { RuleListPage, RuleTag } from "../rule-list-page";

interface PricePattern extends DateFormatRule {
  match_count: number;
  last_matched_at: string | null;
}

export default function AdminPricePatternsPage() {
  return (
    <RuleListPage<PricePattern>
      table="price_patterns"
      route="price-patterns"
      title="Price Patterns"
      noun={{ one: "price pattern", many: "price patterns" }}
      sourceOf={(rule) => rule.source}
      nameOf={(rule) => rule.pattern_name}
      renderTags={(rule) => <RuleTag>P{rule.priority}</RuleTag>}
      renderBody={(rule) => (
        <>
          <RegexRuleBody table="price_patterns" rule={rule} />
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            {rule.match_count} hits
            {rule.last_matched_at && (
              <span> · last fired {new Date(rule.last_matched_at).toLocaleDateString()}</span>
            )}
          </p>
        </>
      )}
    />
  );
}
