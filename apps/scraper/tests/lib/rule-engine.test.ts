import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  tryRules,
  loadRules,
  clearRuleCache,
  saveRule,
  isCoveredByActiveRule,
} from "../../src/lib/rules/rule-engine.js";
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
        return { start: String(h).padStart(2,'0')+':'+m[2], end: null, date: '2026-01-01', endDate: null };
      `,
      }),
    ];
    const result = tryRules(rules, "Event at 10:30 AM today");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:30");
  });

  it("returns null when no rules match", () => {
    const rules = [
      makeRule({
        regex_pattern: "NEVER_MATCH",
        extract_logic: "return { start: '10:00', end: null, date: '2026-01-01', endDate: null };",
      }),
    ];
    expect(tryRules(rules, "random text")).toBeNull();
  });

  it("skips inactive rules", () => {
    const rules = [
      makeRule({
        is_active: false,
        extract_logic: "return { start: '10:00', end: null, date: '2026-01-01', endDate: null };",
      }),
    ];
    expect(tryRules(rules, "anything")).toBeNull();
  });

  it("tries rules in order and returns first match", () => {
    const rules = [
      makeRule({
        priority: 20,
        regex_pattern: "morning",
        extract_logic: "return { start: '09:00', end: null, date: '2026-01-01', endDate: null };",
      }),
      makeRule({
        priority: 10,
        regex_pattern: ".*",
        extract_logic: "return { start: '12:00', end: null, date: '2026-01-01', endDate: null };",
      }),
    ];
    expect(tryRules(rules, "morning event")!.start).toBe("09:00");
  });

  it("skips rules with broken extract_logic", () => {
    const rules = [
      makeRule({ regex_pattern: ".*", extract_logic: "throw new Error('broken');" }),
      makeRule({
        regex_pattern: ".*",
        extract_logic: "return { start: '15:00', end: null, date: '2026-01-01', endDate: null };",
      }),
    ];
    expect(tryRules(rules, "test")!.start).toBe("15:00");
  });

  it("returns null when result has start but no date", () => {
    const rules = [
      makeRule({
        regex_pattern: ".*",
        extract_logic: "return { start: '10:00', end: null, date: null, endDate: null };",
      }),
    ];
    expect(tryRules(rules, "test")).toBeNull();
  });

  it("returns null for empty rules array", () => {
    expect(tryRules([], "test")).toBeNull();
  });
});

describe("isCoveredByActiveRule", () => {
  beforeEach(() => {
    clearRuleCache();
    mockFrom.mockReset();
  });

  function serveRules(rules: DateFormatRule[]) {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: rules }),
          }),
        }),
      }),
    });
  }

  const singleDate = makeRule({
    source: "sportshub",
    regex_pattern: "\\b(\\d{1,2})\\s+(Oct)\\s+(\\d{4})\\b",
    extract_logic:
      "const m = text.match(/(\\d{1,2})\\s+Oct\\s+(\\d{4})/); return m ? { start: null, end: null, date: m[2] + '-10-' + m[1].padStart(2, '0'), endDate: null } : null;",
  });

  it("is true when an active rule yields a date for the text", async () => {
    serveRules([singleDate]);
    expect(await isCoveredByActiveRule("sportshub", "13 Oct 2026")).toBe(true);
  });

  it("is false when no active rule yields a date", async () => {
    serveRules([singleDate]);
    expect(await isCoveredByActiveRule("sportshub", "Various dates")).toBe(false);
  });

  it("is false when the source has no active rules", async () => {
    serveRules([]);
    expect(await isCoveredByActiveRule("sportshub", "13 Oct 2026")).toBe(false);
  });
});

describe("loadRules", () => {
  beforeEach(() => {
    clearRuleCache();
    mockFrom.mockReset();
  });

  it("fetches rules from supabase and caches them", async () => {
    const mockRules = [makeRule({ id: "r1" }), makeRule({ id: "r2" })];
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: mockRules }),
          }),
        }),
      }),
    });

    const rules = await loadRules("sistic");
    expect(rules).toHaveLength(2);

    // Second call should use cache (mockFrom not called again)
    mockFrom.mockClear();
    const cached = await loadRules("sistic");
    expect(cached).toHaveLength(2);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  // Every learned rule is saved at priority 5 and tryRules returns the FIRST
  // match, so within a priority the winner used to be whatever physical row
  // order Postgres returned — which any UPDATE can reshuffle (2026-10-11: the
  // newest sportshub clones sat first). Ties now break oldest-first, the order
  // the 2026-08-10 dedup migration assumed and the one the live corpus agrees
  // with (0 of 498 live texts change answer).
  it("breaks priority ties by created_at, oldest first, whatever order the DB returns", async () => {
    const newer = makeRule({ id: "b", priority: 5, created_at: "2026-10-09T00:00:00Z" });
    const oldest = makeRule({ id: "c", priority: 5, created_at: "2026-04-07T00:00:00Z" });
    const middle = makeRule({ id: "a", priority: 5, created_at: "2026-06-01T00:00:00Z" });
    const urgent = makeRule({ id: "d", priority: 9, created_at: "2026-10-10T00:00:00Z" });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [newer, urgent, oldest, middle] }),
          }),
        }),
      }),
    });

    const rules = await loadRules("sportshub");

    expect(rules.map((r) => r.id)).toEqual(["d", "c", "a", "b"]);
  });

  it("returns empty array when supabase returns null data", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: null }),
          }),
        }),
      }),
    });

    const rules = await loadRules("unknown");
    expect(rules).toEqual([]);
  });
});

describe("clearRuleCache", () => {
  it("clears the cache so next loadRules fetches again", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [makeRule()] }),
          }),
        }),
      }),
    });

    await loadRules("sistic");
    clearRuleCache();

    mockFrom.mockClear();
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [] }),
          }),
        }),
      }),
    });

    const rules = await loadRules("sistic");
    expect(rules).toEqual([]);
    expect(mockFrom).toHaveBeenCalled();
  });
});

describe("saveRule", () => {
  beforeEach(() => {
    mockFrom.mockReset();
  });

  it("upserts a rule to supabase", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({
      upsert: upsertMock,
    });

    await saveRule("sistic", {
      pattern_name: "test_pattern",
      regex_pattern: "\\d+",
      extract_function: "return null;",
      examples: ["test input"],
    });

    expect(mockFrom).toHaveBeenCalledWith("date_format_rules");
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "sistic",
        pattern_name: "test_pattern",
        regex_pattern: "\\d+",
        extract_logic: "return null;",
        example_input: "test input",
        priority: 5,
        is_active: true,
        auto_generated: true,
      }),
      // BEHAVIOUR CHANGE (2026-08-10): was "source,pattern_name". That key
      // deduped on a label the MODEL invents, so the same format under a new
      // name inserted a synonym — production accumulated 71 duplicates (22.8%
      // of 312 rules), meetup alone holding 12 rows for one identical ISO 8601
      // regex. A format's identity is its regex.
      { onConflict: "source,regex_pattern" },
    );
  });

  it("handles empty examples array", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({
      upsert: upsertMock,
    });

    await saveRule("test", {
      pattern_name: "p",
      regex_pattern: ".*",
      extract_function: "return null;",
      examples: [],
    });

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ example_input: null }),
      expect.anything(),
    );
  });

  it("throws when supabase returns an error (no longer silent)", async () => {
    const upsertMock = vi.fn().mockResolvedValue({
      error: {
        message: 'null value in column "extract_logic" violates not-null constraint',
        details: "Failing row contains (..., null, ...)",
        hint: null,
      },
    });
    mockFrom.mockReturnValue({ upsert: upsertMock });

    await expect(
      saveRule("sistic", {
        pattern_name: "broken_rule",
        regex_pattern: ".*",
        extract_function: "",
        examples: [],
      }),
    ).rejects.toThrow(/saveRule failed.*not-null/);
  });

  it("resolves cleanly when supabase returns no error", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert: upsertMock });

    await expect(
      saveRule("sistic", {
        pattern_name: "good_rule",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      }),
    ).resolves.toBeUndefined();
  });

  it("defaults is_active=true when no options are provided", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert: upsertMock });

    await saveRule("sistic", {
      pattern_name: "p",
      regex_pattern: ".*",
      extract_function: "return null;",
      examples: [],
    });

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ is_active: true }),
      expect.anything(),
    );
  });

  it("persists is_active=false when caller opts in (low-confidence rule bypass)", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert: upsertMock });

    await saveRule(
      "sistic",
      {
        pattern_name: "p",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
      { is_active: false },
    );

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ is_active: false }),
      expect.anything(),
    );
  });

  it("persists is_active=true when caller passes it explicitly", async () => {
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert: upsertMock });

    await saveRule(
      "sistic",
      {
        pattern_name: "p",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
      { is_active: true },
    );

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ is_active: true }),
      expect.anything(),
    );
  });
});
