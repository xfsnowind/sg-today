/**
 * #243: a failed `price_patterns` read must not pass for "this source has no
 * learned price rules", and must not be cached as that for the rest of the run.
 *
 * The date side had the same shape until #134. supabase-js does not throw on a
 * failed query: a PostgREST error and a network error both come back as
 * `{ data: null, error }`. `loadPricePatterns` read only `data`, so a timeout
 * became an empty rule list, cached for the run, and said nowhere. Every
 * visitsg / mandai price a learned rule would have read then went to DeepSeek,
 * or stayed empty.
 *
 * The chosen behaviour is the date side's: the event goes on without the rules
 * (`tryPricePatterns` still answers null, so stb / mandai fall back as for a
 * prose no rule matches), the failure is logged and drained into the digest,
 * and the next call reads the table again, up to `MAX_RULE_READS` failed reads
 * per source per run.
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

import { clearPricePatternCache, tryPricePatterns } from "../../src/lib/price/price-runner.js";
import { drainRuleReadFailures, MAX_RULE_READS } from "../../src/lib/rules/learned-rules.js";

const RULE = {
  id: "p1",
  source: "visitsg",
  pattern_name: "tickets_from_x",
  regex_pattern: "tickets?\\s+from\\s+\\$(\\d+)",
  extract_logic:
    "const m = text.match(/tickets?\\s+from\\s+\\$(\\d+)/i); if (!m) return null; return { min: parseInt(m[1], 10), max: parseInt(m[1], 10), currency: 'SGD' };",
  priority: 5,
  is_active: true,
};
const PROSE = "Tickets from $40";
const PRICE = { min: 40, max: 40, currency: "SGD" };
const TIMEOUT = { data: null, error: { message: "upstream timeout", code: "57014" } };

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearPricePatternCache();
  drainRuleReadFailures();
  reads.length = 0;
  table.queries = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logsNaming = (needle: string) =>
  [...errorSpy.mock.calls, ...warnSpy.mock.calls].filter((c) => c.join(" ").includes(needle));

describe("a failed price_patterns read (#243)", () => {
  it("control: a good read applies the learned rule", async () => {
    reads.push({ data: [RULE], error: null });
    expect(await tryPricePatterns("visitsg", PROSE)).toEqual(PRICE);
  });

  // stb.ts and mandai.ts call tryPricePatterns with no catch.
  it("answers null for that event instead of throwing", async () => {
    reads.push(TIMEOUT);
    await expect(tryPricePatterns("visitsg", PROSE)).resolves.toBeNull();
  });

  it("is not cached as 'this source has no rules' for the rest of the run", async () => {
    reads.push(TIMEOUT);
    reads.push({ data: [RULE], error: null });
    await tryPricePatterns("visitsg", PROSE);
    expect(await tryPricePatterns("visitsg", PROSE)).toEqual(PRICE);
  });

  it("is logged, naming the table, the source and the error", async () => {
    reads.push(TIMEOUT);
    await tryPricePatterns("logged-src", PROSE);
    const lines = logsNaming("price_patterns");
    expect(lines).toHaveLength(1);
    expect(lines[0].join(" ")).toContain("logged-src");
    expect(lines[0].join(" ")).toContain("upstream timeout");
  });

  // A query can also reject (a fetch that fails, a client that throws) rather
  // than resolve with `{ error }`. That must be reported the same way, not
  // swallowed by the caller's catch as "no learned rule matched".
  it("reports a query that rejects, like one that returns an error", async () => {
    reads.push(new Error("fetch failed"));
    await expect(tryPricePatterns("thrown-src", PROSE)).resolves.toBeNull();
    const lines = logsNaming("price_patterns");
    expect(lines).toHaveLength(1);
    expect(lines[0].join(" ")).toContain("thrown-src");
    expect(lines[0].join(" ")).toContain("fetch failed");
    expect(drainRuleReadFailures()).toEqual([
      { kind: "price", source: "thrown-src", error: "fetch failed", count: 1 },
    ]);
  });

  it("logs once per source however many events it costs", async () => {
    reads.push(TIMEOUT, TIMEOUT, TIMEOUT);
    for (let i = 0; i < 3; i++) await tryPricePatterns("once-src", PROSE);
    expect(logsNaming("price_patterns")).toHaveLength(1);
  });

  it("stops reading the table after MAX_RULE_READS failures, and still reports them", async () => {
    const events = MAX_RULE_READS + 7;
    for (let i = 0; i < events; i++) reads.push(TIMEOUT);
    for (let i = 0; i < events; i++) {
      await expect(tryPricePatterns("mandai", PROSE)).resolves.toBeNull();
    }
    expect(table.queries).toBe(MAX_RULE_READS);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "price", source: "mandai", error: "upstream timeout", count: MAX_RULE_READS },
    ]);
  });

  // stb.ts and mandai.ts run tryPricePatterns under mapWithConcurrency.
  it("shares one read among concurrent events of a source", async () => {
    reads.push(TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => tryPricePatterns("visitsg", PROSE)),
    );
    expect(results).toEqual(Array(6).fill(null));
    expect(table.queries).toBe(1);
    expect(drainRuleReadFailures()).toEqual([
      { kind: "price", source: "visitsg", error: "upstream timeout", count: 1 },
    ]);
  });

  it("a new run (clearPricePatternCache) reads the table again after giving up", async () => {
    for (let i = 0; i < MAX_RULE_READS; i++) reads.push(TIMEOUT);
    for (let i = 0; i < MAX_RULE_READS + 1; i++) await tryPricePatterns("visitsg", PROSE);
    clearPricePatternCache();
    reads.length = 0;
    reads.push({ data: [RULE], error: null });
    expect(await tryPricePatterns("visitsg", PROSE)).toEqual(PRICE);
  });
});
