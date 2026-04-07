import { describe, it, expect, vi } from "vitest";

vi.mock("../src/lib/supabase.js", () => ({ supabase: {} }));

import { tryRules } from "../src/lib/rule-engine.js";
import type { DateFormatRule } from "@sg-today/types";

function makeRule(overrides: Partial<DateFormatRule> = {}): DateFormatRule {
  return {
    id: "1",
    source: "test",
    pattern_name: "test",
    regex_pattern: ".*",
    extract_logic: "return null;",
    example_input: null,
    example_output: null,
    priority: 10,
    is_active: true,
    auto_generated: false,
    created_at: "",
    ...overrides,
  };
}

describe("tryRules", () => {
  it("executes matching rule and returns result", () => {
    const rules = [
      makeRule({
        regex_pattern: "\\d{1,2}:\\d{2}\\s*(AM|PM)",
        extract_logic: `
        const m = text.match(/(\\d{1,2}):(\\d{2})\\s*(AM|PM)/i);
        if (!m) return null;
        let h = parseInt(m[1]);
        if (m[3].toUpperCase()==='PM' && h!==12) h+=12;
        if (m[3].toUpperCase()==='AM' && h===12) h=0;
        return { start: String(h).padStart(2,'0')+':'+m[2], end: null, date: null, endDate: null };
      `,
      }),
    ];
    const result = tryRules(rules, "Event at 10:30 AM today");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:30");
  });

  it("returns null when no rules match", () => {
    const rules = [makeRule({ regex_pattern: "NEVER_MATCH" })];
    expect(tryRules(rules, "random text")).toBeNull();
  });

  it("skips inactive rules", () => {
    const rules = [
      makeRule({
        is_active: false,
        extract_logic: "return { start: '10:00', end: null, date: null, endDate: null };",
      }),
    ];
    expect(tryRules(rules, "anything")).toBeNull();
  });

  it("tries rules in order and returns first match", () => {
    const rules = [
      makeRule({
        priority: 20,
        regex_pattern: "morning",
        extract_logic: "return { start: '09:00', end: null, date: null, endDate: null };",
      }),
      makeRule({
        priority: 10,
        regex_pattern: ".*",
        extract_logic: "return { start: '12:00', end: null, date: null, endDate: null };",
      }),
    ];
    expect(tryRules(rules, "morning event")!.start).toBe("09:00");
  });

  it("skips rules with broken extract_logic", () => {
    const rules = [
      makeRule({ regex_pattern: ".*", extract_logic: "throw new Error('broken');" }),
      makeRule({
        regex_pattern: ".*",
        extract_logic: "return { start: '15:00', end: null, date: null, endDate: null };",
      }),
    ];
    expect(tryRules(rules, "test")!.start).toBe("15:00");
  });
});
