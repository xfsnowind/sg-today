import { describe, it, expect } from "vitest";
import { ISSUE_CATEGORIES, isValidIssueCategory } from "@/app/[locale]/contact/issue-categories";

describe("ISSUE_CATEGORIES", () => {
  it("contains a takedown / data-source request option", () => {
    const values = ISSUE_CATEGORIES.map((c) => c.value);
    expect(values).toContain("data-source");
  });

  it("includes general, bug, partnership, press, other", () => {
    const values = ISSUE_CATEGORIES.map((c) => c.value);
    expect(values).toEqual(
      expect.arrayContaining(["general", "bug", "data-source", "partnership", "press", "other"]),
    );
  });

  it("each entry has a non-empty label and value", () => {
    for (const c of ISSUE_CATEGORIES) {
      expect(c.value).toBeTruthy();
      expect(c.label).toBeTruthy();
    }
  });

  it("data-source label mentions takedown so users understand its purpose", () => {
    const ds = ISSUE_CATEGORIES.find((c) => c.value === "data-source");
    expect(ds!.label.toLowerCase()).toMatch(/takedown|removal|cease|data source/);
  });
});

describe("isValidIssueCategory", () => {
  it("accepts every value in the list", () => {
    for (const c of ISSUE_CATEGORIES) {
      expect(isValidIssueCategory(c.value)).toBe(true);
    }
  });

  it("rejects unknown values", () => {
    expect(isValidIssueCategory("unknown")).toBe(false);
    expect(isValidIssueCategory("")).toBe(false);
    expect(isValidIssueCategory(null as unknown as string)).toBe(false);
    expect(isValidIssueCategory(undefined as unknown as string)).toBe(false);
  });
});
