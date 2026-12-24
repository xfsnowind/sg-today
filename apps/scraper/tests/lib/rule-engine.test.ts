import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";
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

/**
 * A rule whose `extract_logic` THROWS must be counted and logged, not silently
 * swallowed.
 *
 * Why (measured 2026-08-10): `tryRules` had a bare `catch { /* Skip broken
 * rules *\/ }`. That is the only reason a total failure of the rule layer went
 * unnoticed for months — ALL 244 active `date_format_rules` threw on their own
 * `example_input` (the sandbox wraps bodies as `(function(text){BODY})(...)`
 * while DeepSeek stores complete function expressions, so 205 of them were an
 * anonymous function DECLARATION → `SyntaxError: Function statements require a
 * function name`). `/admin/rules` showed "244 active", every scrape re-paid
 * DeepSeek for formats it had supposedly learned, and no test failed.
 *
 * A skip is a legitimate outcome (a rule for a different format), so this must
 * not throw. But an EXECUTION failure is a defect in the rule and has to surface
 * — counted for the digest and logged once per rule.
 *
 * #91: the count was kept but nothing read it. The orchestrator now drains it
 * per scrape into the digest's health section (tests/lib/orchestrator.test.ts).
 */
describe("tryRules surfaces execution failures", () => {
  /** An auto-generated rule for the US date in `6/27/2026`. */
  const esplanadeRule = (over: Partial<DateFormatRule> = {}) =>
    makeRule({
      id: "r1",
      source: "esplanade",
      pattern_name: "test_rule",
      regex_pattern: "\\d{1,2}/\\d{1,2}/\\d{4}",
      extract_logic: "return { start: '08:00', end: null, date: '2026-06-27', endDate: null };",
      priority: 5,
      auto_generated: true,
      created_at: "2026-05-02T00:00:00Z",
      ...over,
    });

  let warnSpy: ReturnType<typeof vi.spyOn>;

  /** Throws recorded so far, summed over rules; drains, as the orchestrator does. */
  const totalThrows = () => drainRuleFailures().reduce((n, f) => n + f.count, 0);

  beforeEach(() => {
    drainRuleFailures();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("counts a rule whose body throws", () => {
    // NOTE: `function(text){...}` is deliberately NOT the example here. That was
    // the production failure shape, but the sandbox now executes it correctly
    // (rule-safety.test.ts) — so it is no longer a throw.
    // Use a body that genuinely cannot run: a syntax error.
    const rules = [esplanadeRule({ extract_logic: "return { unclosed:" })];
    tryRules(rules, "6/27/2026");

    expect(drainRuleFailures()).toEqual([
      {
        kind: "date",
        source: "esplanade",
        patternName: "test_rule",
        error: expect.stringMatching(/Unexpected|SyntaxError/),
        count: 1,
      },
    ]);
  });

  it("logs the failing rule so it is visible in the scrape log", () => {
    tryRules([esplanadeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026");
    expect(warnSpy).toHaveBeenCalled();
    const msg = warnSpy.mock.calls.map((c) => String(c[0])).join(" ");
    expect(msg).toMatch(/esplanade/);
    expect(msg).toMatch(/test_rule/);
  });

  it("still returns null rather than throwing — a broken rule must not abort the scrape", () => {
    expect(
      tryRules([esplanadeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026"),
    ).toBeNull();
  });

  it("keeps trying later rules after one throws", () => {
    const rules = [
      esplanadeRule({ id: "bad", pattern_name: "bad", extract_logic: "throw new Error('boom');" }),
      esplanadeRule({ id: "good", pattern_name: "good" }),
    ];
    const result = tryRules(rules, "6/27/2026");
    expect(result?.date).toBe("2026-06-27");
    // The throw is still recorded even though a later rule succeeded.
    expect(totalThrows()).toBe(1);
  });

  it("does NOT count a non-matching rule as a failure", () => {
    // A rule for another format is a normal skip, not a defect. Counting these
    // would bury the real signal — most rules legitimately don't match most text.
    tryRules([esplanadeRule({ regex_pattern: "never_matches_xyz" })], "6/27/2026");
    expect(totalThrows()).toBe(0);
  });

  it("does NOT count a rule that runs but yields no date", () => {
    // Also a normal outcome: tryRules requires a date and moves on.
    tryRules(
      [
        esplanadeRule({
          extract_logic: "return { start:'08:00', end:null, date:null, endDate:null };",
        }),
      ],
      "6/27/2026",
    );
    expect(totalThrows()).toBe(0);
  });

  it("logs each failing rule only once per run, not once per input", () => {
    const rules = [esplanadeRule({ extract_logic: "throw new Error('boom');" })];
    tryRules(rules, "6/27/2026");
    tryRules(rules, "7/28/2026");
    tryRules(rules, "8/29/2026");
    // Counting every occurrence is right; spamming the log 3x for one broken
    // rule is not — a source with 100 broken rules would drown the scrape log.
    expect(totalThrows()).toBe(3);
    const esplanadeWarnings = warnSpy.mock.calls.filter((c) => String(c[0]).includes("test_rule"));
    expect(esplanadeWarnings).toHaveLength(1);
  });

  it("drainRuleFailures clears the record, so the next scrape counts and logs afresh", () => {
    const rules = [esplanadeRule({ extract_logic: "throw new Error('boom');" })];
    tryRules(rules, "6/27/2026");
    expect(drainRuleFailures()).toMatchObject([{ patternName: "test_rule", error: "Error: boom" }]);
    expect(drainRuleFailures()).toEqual([]);
    tryRules(rules, "7/28/2026");
    expect(totalThrows()).toBe(1);
    expect(warnSpy.mock.calls.filter((c) => String(c[0]).includes("test_rule"))).toHaveLength(2);
  });

  it("keeps one record per rule, with the first error, even when two rules throw", () => {
    tryRules(
      [
        esplanadeRule({ id: "a", pattern_name: "a", extract_logic: "throw new Error('first');" }),
        esplanadeRule({ id: "b", pattern_name: "b", extract_logic: "throw new Error('other');" }),
      ],
      "6/27/2026",
    );
    tryRules(
      [esplanadeRule({ id: "a", pattern_name: "a", extract_logic: "throw new Error('later');" })],
      "7/28/2026",
    );
    expect(drainRuleFailures()).toEqual([
      { kind: "date", source: "esplanade", patternName: "a", error: "Error: first", count: 2 },
      { kind: "date", source: "esplanade", patternName: "b", error: "Error: other", count: 1 },
    ]);
  });

  it("logs but does not count a candidate the validator is still judging", () => {
    tryRules([esplanadeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026", {
      candidate: true,
    });
    expect(drainRuleFailures()).toEqual([]);
    expect(warnSpy).toHaveBeenCalled();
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

const upsert = vi.fn();

/** `date_format_rules` takes the write, unless a case queues another answer. */
function serveUpsert() {
  upsert.mockReset().mockResolvedValue({ error: null });
  mockFrom.mockReset().mockReturnValue({ upsert });
}

/**
 * saveRule dedup key (2026-08-10).
 *
 * Rules were deduped on `(source, pattern_name)`, but `pattern_name` is chosen
 * FREELY BY THE MODEL — so the same format saved under a new name is a brand new
 * row and `onConflict` never fires. Production had 312 rules of which 71 (22.8%)
 * were synonyms; meetup alone carried 12 rows for one byte-identical ISO 8601
 * regex:
 *
 *   iso_8601_datetime_with_timezone, iso_8601_with_timezone,
 *   iso_datetime_with_timezone, iso_datetime_with_offset,
 *   iso8601_datetime_with_tz, iso_8601_datetime_with_tz, ... (12 variants)
 *
 * `temperature: 0.1` reduces but cannot remove naming drift across days and
 * model revisions. This was "fixed" once before (migration 20260409000000) by
 * adding UNIQUE (source, pattern_name) — the wrong key, so four months later the
 * duplicates were back. The format's identity is its `regex_pattern`, not its
 * label, so that is what the conflict target must be.
 *
 * KNOWN REMAINING GAP (measured 2026-08-10). `regex_pattern` is the literal regex
 * STRING, so it only catches byte-identical regexes. Semantically equivalent
 * spellings — added `^…$` anchors, `\s+` vs a literal space, extra capture-group
 * parens — are distinct keys and still insert a new row. Production reached 244
 * active rules covering ~45 real formats: esplanade held 27 rules for ONE format,
 * 26 of which matched the same value. Those were deactivated by
 * `supabase/maintenance/20260810-deactivate-redundant-date-rules.sql`.
 *
 * The clone rows are mostly harmless while every rule in a cluster agrees, but 5
 * esplanade clones read US M/D as D/M ("3/12/2026" -> 2026-12-03). Since all
 * rules share `priority: 5` and `tryRules` returns the FIRST match, which answer
 * won was decided by row order — non-deterministic. Closing this properly needs a
 * normalised conflict key (canonicalised regex, or a hash of the extracted
 * semantics); until then the clones are a cleanup chore, and the `is_active`
 * filter plus the per-format audit is what keeps a wrong clone from winning.
 */
describe("saveRule dedup", () => {
  beforeEach(serveUpsert);

  it("dedupes on the regex pattern, not the model-chosen name", async () => {
    await saveRule("meetup", {
      pattern_name: "iso_8601_datetime_with_tz",
      regex_pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}[+-]\\d{2}:\\d{2}$",
      extract_function: "return null;",
      examples: ["2026-08-19T06:45:00+08:00"],
    });

    expect(mockFrom).toHaveBeenCalledWith("date_format_rules");
    const [, options] = upsert.mock.calls[0];
    // The whole point: a second save of the same regex under a DIFFERENT name
    // must update this row rather than insert a synonym.
    expect(options.onConflict).toBe("source,regex_pattern");
  });

  it("still writes the model's name so /admin/rules stays readable", async () => {
    await saveRule("meetup", {
      pattern_name: "iso_8601_with_offset",
      regex_pattern: "^X$",
      extract_function: "return null;",
      examples: ["x"],
    });

    const [row] = upsert.mock.calls[0];
    expect(row.pattern_name).toBe("iso_8601_with_offset");
    expect(row.regex_pattern).toBe("^X$");
    expect(row.extract_logic).toBe("return null;");
    expect(row.example_input).toBe("x");
    expect(row.auto_generated).toBe(true);
  });

  it("propagates is_active so the inactive path is unchanged", async () => {
    await saveRule(
      "sistic",
      {
        pattern_name: "p",
        regex_pattern: "^Y$",
        extract_function: "return null;",
        examples: [],
      },
      { is_active: false },
    );

    const [row] = upsert.mock.calls[0];
    expect(row.is_active).toBe(false);
    expect(row.example_input).toBeNull();
  });

  it("throws with the source and name when the write fails", async () => {
    upsert.mockResolvedValue({ error: { message: "boom", details: null, hint: null } });
    await expect(
      saveRule("gbtb", {
        pattern_name: "p",
        regex_pattern: "^Z$",
        extract_function: "return null;",
        examples: [],
      }),
    ).rejects.toThrow(/saveRule failed: boom/);
  });
});

/**
 * The two unique constraints can collide (2026-08-24).
 *
 * `date_format_rules` carries BOTH `UNIQUE (source, regex_pattern)` — the
 * upsert's conflict target, one rule per format — and the older
 * `UNIQUE (source, pattern_name)`. The latter is deliberate, not leftover:
 * migration 20260810000000 says "the old key stays enforced (a single source
 * should not reuse one name for two formats either)".
 *
 * But an upsert can only declare ONE conflict target. So when the model reuses
 * an existing `pattern_name` with a DIFFERENT regex, the row is new by the
 * conflict target and duplicate by the other constraint, and the insert dies:
 *
 *   saveRule failed: duplicate key value violates unique constraint
 *   "uq_date_format_rules_source_pattern"
 *
 * Observed in a real scrape (sportshub / "Good Pet Fair") and reproduced
 * directly against production. The learned rule is simply lost — the call to
 * DeepSeek was already paid for, so this is exactly the "a call that cannot end
 * in a saved rule must not be wasted" property the digest exists to protect.
 *
 * Fixed by retrying once with a disambiguated name rather than by dropping the
 * constraint: the constraint encodes a real invariant, and the name is a free
 * label so suffixing it costs nothing.
 */
describe("saveRule — pattern_name collision with a different regex", () => {
  beforeEach(serveUpsert);

  it("retries with a disambiguated name instead of losing the rule", async () => {
    upsert
      .mockResolvedValueOnce({
        error: {
          message:
            'duplicate key value violates unique constraint "uq_date_format_rules_source_pattern"',
        },
      })
      .mockResolvedValueOnce({ error: null });

    await saveRule("sportshub", {
      pattern_name: "day_range_same_month_year",
      regex_pattern: "^A_DIFFERENT_REGEX$",
      extract_function: "return null;",
      examples: ["22 - 23 Aug 2026"],
    });

    expect(upsert).toHaveBeenCalledTimes(2);
    const [retryRow, retryOpts] = upsert.mock.calls[1];
    // Same format, same conflict target — only the free-text label changes.
    expect(retryRow.regex_pattern).toBe("^A_DIFFERENT_REGEX$");
    expect(retryOpts.onConflict).toBe("source,regex_pattern");
    expect(retryRow.pattern_name).not.toBe("day_range_same_month_year");
    expect(retryRow.pattern_name).toMatch(/^day_range_same_month_year_/);
  });

  it("does not retry a failure that is not a pattern_name collision", async () => {
    // A regex-target conflict or any other error must surface as before —
    // retrying under a new name would hide a real problem.
    upsert.mockResolvedValueOnce({ error: { message: "permission denied for relation" } });

    await expect(
      saveRule("sportshub", {
        pattern_name: "whatever",
        regex_pattern: "^X$",
        extract_function: "return null;",
        examples: ["x"],
      }),
    ).rejects.toThrow(/permission denied/);

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("reports the collision retry failing so a lost rule is still visible", async () => {
    upsert
      .mockResolvedValueOnce({
        error: {
          message:
            'duplicate key value violates unique constraint "uq_date_format_rules_source_pattern"',
        },
      })
      .mockResolvedValueOnce({ error: { message: "still broken" } });

    // saveRule THROWS on failure; the caller catches and records it for the
    // digest's "Rule Save Failures" section, so the loss stays visible.
    await expect(
      saveRule("sportshub", {
        pattern_name: "day_range_same_month_year",
        regex_pattern: "^B$",
        extract_function: "return null;",
        examples: ["x"],
      }),
    ).rejects.toThrow(/still broken/);

    expect(upsert).toHaveBeenCalledTimes(2);
  });
});
