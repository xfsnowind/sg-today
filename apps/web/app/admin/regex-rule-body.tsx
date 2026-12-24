import type { ComponentProps } from "react";
import type { DateFormatRule } from "@sg-today/types";
import { RuleResultPreview } from "./rule-result-preview";

/** The card body of a rule made of a regex and learned code: a date rule or a price pattern. */
export function RegexRuleBody({
  table,
  rule,
}: {
  table: ComponentProps<typeof RuleResultPreview>["table"];
  rule: Pick<DateFormatRule, "regex_pattern" | "extract_logic" | "example_input">;
}) {
  return (
    <>
      <p className="text-xs font-mono text-[var(--color-text-muted)] truncate">
        {rule.regex_pattern}
      </p>
      {rule.example_input && (
        <p className="text-xs text-[var(--color-text-muted)] mt-1">
          Example: {rule.example_input.slice(0, 80)}
        </p>
      )}
      <RuleResultPreview
        table={table}
        regexPattern={rule.regex_pattern}
        extractLogic={rule.extract_logic}
        exampleInput={rule.example_input}
      />
    </>
  );
}
