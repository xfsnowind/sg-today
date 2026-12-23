/**
 * Contact form issue categories. Used by both the form UI and the API
 * validator to keep the dropdown <-> backend in sync.
 *
 * `ISSUE_CATEGORY_VALUES` — machine values only (used by the form + API).
 * `ISSUE_CATEGORIES` — kept for backward compatibility (API route uses
 *   `labelForCategory` to build email subjects in English).
 */

/** What the contact form posts to /api/contact. */
export interface ContactRequest {
  name?: string;
  email: string;
  /** One of `ISSUE_CATEGORY_VALUES`. */
  category: string;
  message: string;
}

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

/** Ordered list of machine values — use with t("contact.categories.<value>") in the UI. */
export const ISSUE_CATEGORY_VALUES = ISSUE_CATEGORIES.map((c) => c.value) as string[];

const VALID_VALUES = new Set(ISSUE_CATEGORIES.map((c) => c.value));

export function isValidIssueCategory(value: unknown): boolean {
  return typeof value === "string" && VALID_VALUES.has(value);
}

export function labelForCategory(value: string): string {
  return ISSUE_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}
