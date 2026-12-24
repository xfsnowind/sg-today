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
 *
 * The retries are bounded. Without a bound, an outage that lasts (a revoked
 * grant, a renamed table, Supabase down) re-read the table, and waited out its
 * timeout, on every date of the source. After `MAX_RULE_READS` failed reads the
 * run goes on without that source's rules, and the digest still reports it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An Error entry stands for a query that rejects instead of returning `{ error }`.
const reads: Array<{ data: unknown; error: unknown } | Error> = [];
const table = { queries: 0 };
vi.mock("../../src/lib/store/supabase.js", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    // A tick of latency, like a real round trip, so concurrent callers overlap.
    order: () =>
      new Promise((resolve, reject) =>
        setTimeout(() => {
          const next = reads.shift() ?? { data: [], error: null };
          if (next instanceof Error) reject(next);
          else resolve(next);
        }, 0),
      ),
  };
  return {
    supabase: {
      from: () => {
        table.queries += 1;
        return chain;
      },
    },
  };
});

import { extractDateTime } from "../../src/lib/dates/date-handler.js";
import { drainRuleReadFailures, MAX_RULE_READS } from "../../src/lib/rules/learned-rules.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";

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
  drainRuleReadFailures();
  reads.length = 0;
  table.queries = 0;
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

  // A query can also reject (a fetch that fails, a client that throws) rather
  // than resolve with `{ error }`. That must be reported the same way, not
  // swallowed by the caller's catch as "no learned rule matched".
  it("reports a query that rejects, like one that returns an error", async () => {
    reads.push(new Error("fetch failed"));
    await expect(extractDateTime(TEXT, "thrown-src")).resolves.toBeNull();
    const lines = logsNaming("date_format_rules");
    expect(lines).toHaveLength(1);
    expect(lines[0].join(" ")).toContain("thrown-src");
    expect(lines[0].join(" ")).toContain("fetch failed");
    expect(drainRuleReadFailures()).toEqual([
      { kind: "date", source: "thrown-src", error: "fetch failed", count: 1 },
    ]);
  });

  it("logs once per source however many extractions it costs", async () => {
    reads.push(TIMEOUT, TIMEOUT, TIMEOUT);
    // A source logs once per run (until the orchestrator drains the record),
    // so this test uses a source no other test here has logged.
    for (let i = 0; i < 3; i++) await extractDateTime(TEXT, "once-src");
    expect(logsNaming("date_format_rules")).toHaveLength(1);
  });

  it("stops reading the table after MAX_RULE_READS failures, and still reports them", async () => {
    const extractions = MAX_RULE_READS + 7;
    for (let i = 0; i < extractions; i++) reads.push(TIMEOUT);
    for (let i = 0; i < extractions; i++) {
      await expect(extractDateTime(TEXT, "down-src")).resolves.toBeNull();
    }
    expect(table.queries).toBe(MAX_RULE_READS);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "date", source: "down-src", error: "upstream timeout", count: MAX_RULE_READS },
    ]);
  });

  it("shares one read among concurrent extractions of a source", async () => {
    reads.push(TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => extractDateTime(TEXT, "busy-src")),
    );
    expect(results).toEqual(Array(6).fill(null));
    expect(table.queries).toBe(1);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "date", source: "busy-src", error: "upstream timeout", count: 1 },
    ]);
  });

  it("a new run (clearRuleCache) reads the table again after giving up", async () => {
    for (let i = 0; i < MAX_RULE_READS; i++) reads.push(TIMEOUT);
    for (let i = 0; i < MAX_RULE_READS + 1; i++) await extractDateTime(TEXT, "down-src");
    clearRuleCache();
    reads.length = 0;
    reads.push({ data: [RULE], error: null });
    expect((await extractDateTime(TEXT, "down-src"))?.date).toBe("2026-12-25");
  });
});
