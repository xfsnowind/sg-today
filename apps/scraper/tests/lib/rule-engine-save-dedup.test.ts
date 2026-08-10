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
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();
const from = vi.fn(() => ({ upsert }));

vi.mock("../../src/lib/supabase.js", () => ({ supabase: { from } }));

describe("saveRule dedup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upsert.mockResolvedValue({ error: null });
  });

  it("dedupes on the regex pattern, not the model-chosen name", async () => {
    const { saveRule } = await import("../../src/lib/rule-engine.js");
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
    const { saveRule } = await import("../../src/lib/rule-engine.js");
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
    const { saveRule } = await import("../../src/lib/rule-engine.js");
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
    const { saveRule } = await import("../../src/lib/rule-engine.js");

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
