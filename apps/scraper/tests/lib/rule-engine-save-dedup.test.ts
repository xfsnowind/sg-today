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
import { beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();
const from = vi.fn(() => ({ upsert }));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from } }));

describe("saveRule dedup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upsert.mockResolvedValue({ error: null });
  });

  it("dedupes on the regex pattern, not the model-chosen name", async () => {
    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
    await saveRule("meetup", {
      pattern_name: "iso_8601_datetime_with_tz",
      regex_pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}[+-]\\d{2}:\\d{2}$",
      extract_function: "return null;",
      examples: ["2026-08-19T06:45:00+08:00"],
    });

    expect(from).toHaveBeenCalledWith("date_format_rules");
    const [, options] = upsert.mock.calls[0];
    // The whole point: a second save of the same regex under a DIFFERENT name
    // must update this row rather than insert a synonym.
    expect(options.onConflict).toBe("source,regex_pattern");
  });

  it("still writes the model's name so /admin/rules stays readable", async () => {
    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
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
    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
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
    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");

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
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retries with a disambiguated name instead of losing the rule", async () => {
    upsert
      .mockResolvedValueOnce({
        error: {
          message:
            'duplicate key value violates unique constraint "uq_date_format_rules_source_pattern"',
        },
      })
      .mockResolvedValueOnce({ error: null });

    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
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

    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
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

    const { saveRule } = await import("../../src/lib/rules/rule-engine.js");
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
