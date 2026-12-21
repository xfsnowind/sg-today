/**
 * savePricePattern conflict key (issue #84).
 *
 * `price_patterns` was written with `upsert(..., { onConflict: "source,pattern_name" })`,
 * but `pattern_name` is a label the model picks freely. A format's identity is
 * its regex (see `saveRule` in rule-engine.ts and migration 20260810000000,
 * which fixed the same key on `date_format_rules`). Keyed on the name:
 *   1. the same regex under a new name inserts a synonym row;
 *   2. a different regex under a reused name OVERWRITES the stored rule
 *      (regex, extract_logic and is_active), so a working pattern is lost.
 *
 * The fake table models the LIVE schema (20260503010000_add_price_patterns.sql):
 * its only unique key is `(source, pattern_name)`. An insert that repeats it is
 * rejected with 23505, and an upsert whose conflict target names no unique key
 * with 42P10, as Postgres does, so a fix that leans on a `(source,
 * regex_pattern)` constraint that does not exist yet fails here exactly as it
 * would in production. Reads snapshot the rows when called, so two saves
 * started together both read before either writes, which is the race
 * `mapWithConcurrency` in stb/mandai can produce.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const UNIQUE_KEY = ["source", "pattern_name"];
  const rows: Row[] = [];
  let clock = 0;
  const state = { readError: null as { message: string } | null };

  const supabase = {
    from: () => ({
      select: () => {
        const filters: [string, unknown][] = [];
        const query = {
          eq(column: string, value: unknown) {
            filters.push([column, value]);
            return query;
          },
          // Rows are kept in insertion (= created_at) order already.
          order: async () => {
            if (state.readError) return { data: null, error: state.readError };
            const data = rows
              .filter((r) => filters.every(([column, value]) => r[column] === value))
              .map((r) => ({ ...r }));
            return { data, error: null };
          },
        };
        return query;
      },
      insert: async (row: Row) => {
        if (rows.some((r) => UNIQUE_KEY.every((column) => r[column] === row[column]))) {
          return {
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "price_patterns_source_pattern_name_key"',
            },
          };
        }
        rows.push({ ...row, id: `row-${++clock}`, created_at: clock });
        return { error: null };
      },
      update: (patch: Row) => ({
        eq: async (column: string, value: unknown) => {
          for (const r of rows) if (r[column] === value) Object.assign(r, patch);
          return { error: null };
        },
      }),
      upsert: async (row: Row, { onConflict }: { onConflict: string }) => {
        const target = onConflict.split(",");
        if (target.join() !== UNIQUE_KEY.join()) {
          return {
            error: {
              code: "42P10",
              message:
                "there is no unique or exclusion constraint matching the ON CONFLICT specification",
            },
          };
        }
        const hit = rows.find((r) => target.every((column) => r[column] === row[column]));
        if (hit) Object.assign(hit, row);
        else rows.push({ ...row, id: `row-${++clock}`, created_at: clock });
        return { error: null };
      },
    }),
  };

  return {
    supabase,
    rows,
    state,
    reset() {
      rows.length = 0;
      clock = 0;
      state.readError = null;
    },
  };
});

vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.supabase }));

import { savePricePattern } from "../../src/lib/price-runner.js";

const FROM_REGEX = "from\\s*\\$(\\d+)";
const RANGE_REGEX = "\\$(\\d+)\\s*-\\s*\\$(\\d+)";

beforeEach(() => {
  db.reset();
});

describe("savePricePattern dedups on the regex, not the model-chosen name", () => {
  it("updates the stored rule when the model renames the same regex", async () => {
    await savePricePattern("visitsg", {
      pattern_name: "tickets_from_price",
      regex_pattern: FROM_REGEX,
      extract_function: "return { min: 1, max: 1, currency: 'SGD' };",
      examples: ["Tickets from $20"],
    });
    await savePricePattern("visitsg", {
      pattern_name: "from_dollar_amount",
      regex_pattern: FROM_REGEX,
      extract_function: "return { min: 2, max: 2, currency: 'SGD' };",
      examples: ["From $35"],
    });

    const stored = db.rows.filter((r) => r.regex_pattern === FROM_REGEX);
    expect(stored).toHaveLength(1);
    expect(stored[0].extract_logic).toBe("return { min: 2, max: 2, currency: 'SGD' };");
  });

  it("keeps the stored rule when a different regex reuses its name", async () => {
    await savePricePattern("visitsg", {
      pattern_name: "price_range",
      regex_pattern: FROM_REGEX,
      extract_function: "return { min: 1, max: 1, currency: 'SGD' };",
      examples: ["Tickets from $20"],
    });
    await savePricePattern(
      "visitsg",
      {
        pattern_name: "price_range",
        regex_pattern: RANGE_REGEX,
        extract_function: "return { min: 2, max: 3, currency: 'SGD' };",
        examples: ["$20 - $50"],
      },
      { is_active: false },
    );

    const first = db.rows.find((r) => r.regex_pattern === FROM_REGEX);
    expect(first).toMatchObject({
      pattern_name: "price_range",
      extract_logic: "return { min: 1, max: 1, currency: 'SGD' };",
      is_active: true,
    });

    // The new regex is not lost either: it lands under a disambiguated name.
    const second = db.rows.find((r) => r.regex_pattern === RANGE_REGEX);
    expect(second).toMatchObject({ is_active: false });
    expect(second!.pattern_name).not.toBe("price_range");
    expect(second!.pattern_name).toMatch(/^price_range_/);
  });

  it("stores a new regex under the model's own name when that name is free", async () => {
    await savePricePattern("mandai", {
      pattern_name: "adult_ticket_price",
      regex_pattern: FROM_REGEX,
      extract_function: "return null;",
      examples: ["From $35"],
    });
    // The same name on ANOTHER source is not a collision.
    await savePricePattern("visitsg", {
      pattern_name: "adult_ticket_price",
      regex_pattern: RANGE_REGEX,
      extract_function: "return null;",
      examples: ["$20 - $50"],
    });

    expect(db.rows.map((r) => [r.source, r.pattern_name])).toEqual([
      ["mandai", "adult_ticket_price"],
      ["visitsg", "adult_ticket_price"],
    ]);
  });

  it("fails loudly instead of writing blind when the stored patterns cannot be read", async () => {
    // Without the read it cannot tell an update from an overwrite, so a failed
    // read must surface in ruleSaveError (and the digest), not guess.
    db.state.readError = { message: "permission denied for table price_patterns" };

    await expect(
      savePricePattern("visitsg", {
        pattern_name: "price_range",
        regex_pattern: RANGE_REGEX,
        extract_function: "return null;",
        examples: ["$20 - $50"],
      }),
    ).rejects.toThrow(/savePricePattern failed: permission denied/);
    expect(db.rows).toHaveLength(0);
  });
});

describe("savePricePattern under concurrent saves (mapWithConcurrency)", () => {
  it("never overwrites a rule that a concurrent save stored under the same name", async () => {
    await Promise.all([
      savePricePattern("mandai", {
        pattern_name: "adult_ticket_price",
        regex_pattern: FROM_REGEX,
        extract_function: "return { min: 1, max: 1, currency: 'SGD' };",
        examples: ["From $35"],
      }),
      savePricePattern(
        "mandai",
        {
          pattern_name: "adult_ticket_price",
          regex_pattern: RANGE_REGEX,
          extract_function: "return { min: 2, max: 3, currency: 'SGD' };",
          examples: ["$20 - $50"],
        },
        { is_active: false },
      ),
    ]);

    expect(db.rows).toHaveLength(2);
    expect(db.rows.find((r) => r.regex_pattern === FROM_REGEX)).toMatchObject({
      pattern_name: "adult_ticket_price",
      extract_logic: "return { min: 1, max: 1, currency: 'SGD' };",
      is_active: true,
    });
    const second = db.rows.find((r) => r.regex_pattern === RANGE_REGEX);
    expect(second).toMatchObject({
      extract_logic: "return { min: 2, max: 3, currency: 'SGD' };",
      is_active: false,
    });
    expect(second!.pattern_name).toMatch(/^adult_ticket_price_/);
  });

  it("keeps one row when two concurrent saves learn the same regex under the same name", async () => {
    const save = (body: string) =>
      savePricePattern("mandai", {
        pattern_name: "adult_ticket_price",
        regex_pattern: FROM_REGEX,
        extract_function: body,
        examples: ["From $35"],
      });
    await Promise.all([save("return null;"), save("return null;")]);

    expect(db.rows.filter((r) => r.regex_pattern === FROM_REGEX)).toHaveLength(1);
  });
});

describe("a re-learn of a stored regex leaves the row's on/off state and priority alone", () => {
  async function storeRule(overrides: Record<string, unknown>) {
    await savePricePattern("visitsg", {
      pattern_name: "tickets_from_price",
      regex_pattern: FROM_REGEX,
      extract_function: "return { min: 1, max: 1, currency: 'SGD' };",
      examples: ["Tickets from $20"],
    });
    // What an admin (or a later reviewed edit) leaves on the row.
    Object.assign(db.rows[0], overrides);
  }

  it("does not switch off or rewrite a live rule on a low-confidence re-learn", async () => {
    await storeRule({ priority: 9 });

    await savePricePattern(
      "visitsg",
      {
        pattern_name: "from_dollar_amount",
        regex_pattern: FROM_REGEX,
        extract_function: "return { min: 2, max: 2, currency: 'SGD' };",
        examples: ["From $35"],
      },
      { is_active: false },
    );

    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({
      pattern_name: "tickets_from_price",
      extract_logic: "return { min: 1, max: 1, currency: 'SGD' };",
      is_active: true,
      priority: 9,
    });
  });

  it("does not switch back on a rule an admin turned off", async () => {
    await storeRule({ is_active: false, priority: 9 });

    await savePricePattern("visitsg", {
      pattern_name: "from_dollar_amount",
      regex_pattern: FROM_REGEX,
      extract_function: "return { min: 2, max: 2, currency: 'SGD' };",
      examples: ["From $35"],
    });

    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({
      pattern_name: "tickets_from_price",
      extract_logic: "return { min: 2, max: 2, currency: 'SGD' };",
      is_active: false,
      priority: 9,
    });
  });
});
