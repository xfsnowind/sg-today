/**
 * #134: a failed `date_format_rules` read must not pass for "this source has no
 * learned rules", and must not be cached as that for the rest of the run.
 *
 * supabase-js does not throw on a failed query: a PostgREST error and a network
 * error both come back as `{ data: null, error }`. `loadRules` read only `data`,
 * so `data ?? []` turned a timeout into an empty rule list, `ruleCache` kept it
 * for the whole run, and nothing was logged or reported. One blip switched off
 * every learned date rule of that source until the next day.
 *
 * The chosen behaviour: the scrape goes on without the rules for that one
 * extraction (the lower layers and DeepSeek still run, as for a text no rule
 * matches), the failure is logged and drained into the digest, and the next
 * extraction reads the table again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads: Array<{ data: unknown; error: unknown }> = [];
vi.mock("../../src/lib/supabase.js", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => Promise.resolve(reads.shift() ?? { data: [], error: null }),
  };
  return { supabase: { from: () => chain } };
});

import { extractDateTime } from "../../src/lib/date-handler.js";
import { clearRuleCache } from "../../src/lib/rule-engine.js";

const RULE = {
  id: "r1",
  source: "test-src",
  pattern_name: "code",
  regex_pattern: "XYZ-CODE",
  extract_logic: 'return { start: "10:00", end: null, date: "2026-12-25", endDate: null };',
  example_input: null,
  example_output: null,
  priority: 5,
  is_active: true,
  auto_generated: true,
  created_at: "2026-01-01",
};
const TEXT = "XYZ-CODE-77";
const TIMEOUT = { data: null, error: { message: "upstream timeout", code: "57014" } };

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearRuleCache();
  reads.length = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logsNaming = (needle: string) =>
  [...errorSpy.mock.calls, ...warnSpy.mock.calls].filter((c) => c.join(" ").includes(needle));

describe("a failed date_format_rules read (#134)", () => {
  it("control: a good read applies the learned rule", async () => {
    reads.push({ data: [RULE], error: null });
    expect((await extractDateTime(TEXT, "test-src"))?.date).toBe("2026-12-25");
  });

  it("goes on without the rules for that extraction instead of failing it", async () => {
    reads.push(TIMEOUT);
    await expect(extractDateTime(TEXT, "test-src")).resolves.toBeNull();
  });

  it("is not cached as 'this source has no rules' for the rest of the run", async () => {
    reads.push(TIMEOUT);
    reads.push({ data: [RULE], error: null });
    await extractDateTime(TEXT, "test-src");
    expect((await extractDateTime(TEXT, "test-src"))?.date).toBe("2026-12-25");
  });

  it("is logged, naming the table, the source and the error", async () => {
    reads.push(TIMEOUT);
    await extractDateTime(TEXT, "logged-src");
    const lines = logsNaming("date_format_rules");
    expect(lines).toHaveLength(1);
    expect(lines[0].join(" ")).toContain("logged-src");
    expect(lines[0].join(" ")).toContain("upstream timeout");
  });

  it("logs once per source however many extractions it costs", async () => {
    reads.push(TIMEOUT, TIMEOUT, TIMEOUT);
    // A source logs once per run (until the orchestrator drains the record),
    // so this test uses a source no other test here has logged.
    for (let i = 0; i < 3; i++) await extractDateTime(TEXT, "once-src");
    expect(logsNaming("date_format_rules")).toHaveLength(1);
  });
});
