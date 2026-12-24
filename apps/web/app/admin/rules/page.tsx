"use client";

export const runtime = "edge";

import type { DateFormatRule } from "@sg-today/types";
import { Pager, PageSizeSelect } from "../pager";
import { RegexRuleBody } from "../regex-rule-body";
import { RuleListPage, RuleTag } from "../rule-list-page";

export default function AdminRulesPage() {
  return (
    <RuleListPage<DateFormatRule>
      table="date_format_rules"
      route="rules"
      title="Extraction Rules"
      noun={{ one: "rule", many: "rules" }}
      sourceOf={(rule) => rule.source}
      nameOf={(rule) => rule.pattern_name}
      rowAttr={(rule) => ({ "data-rule-name": rule.pattern_name })}
      renderTags={(rule) => <RuleTag>P{rule.priority}</RuleTag>}
      renderBody={(rule) => <RegexRuleBody table="date_format_rules" rule={rule} />}
      pager={{
        renderNav: (props) => <Pager {...props} />,
        renderPageSize: (props) => <PageSizeSelect {...props} />,
      }}
    />
  );
}
