/**
 * Contact form issue categories. Used by both the form UI and the API
 * validator to keep the dropdown <-> backend in sync.
 */

export interface IssueCategory {
  value: string;
  label: string;
}

export const ISSUE_CATEGORIES: readonly IssueCategory[] = [
  { value: "general", label: "General feedback or suggestion" },
  { value: "bug", label: "Bug report" },
  { value: "data-source", label: "Data source / takedown request (cease-and-desist)" },
  { value: "partnership", label: "Partnership or data licensing inquiry" },
  { value: "press", label: "Press inquiry" },
  { value: "other", label: "Other" },
] as const;

const VALID_VALUES = new Set(ISSUE_CATEGORIES.map((c) => c.value));

export function isValidIssueCategory(value: unknown): boolean {
  return typeof value === "string" && VALID_VALUES.has(value);
}

export function labelForCategory(value: string): string {
  return ISSUE_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}
