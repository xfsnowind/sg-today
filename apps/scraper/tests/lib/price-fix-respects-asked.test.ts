/**
 * `runPriceFix` (the audit-time fixer) must respect `price_asked_at`.
 *
 * This is the interaction that makes reusing `raw_price_text` viable at all. That
 * function selects exactly
 *
 *   is_free = false AND price_min IS NULL AND raw_price_text IS NOT NULL
 *
 * which, now that `applyPriceAutoFix` writes the snippet back, is PRECISELY the
 * set of events we just recorded as unanswerable. Without this filter the repeat
 * billing simply moves out of the scrape and into every audit run — the events
 * would be re-sent to DeepSeek there instead.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { captured } = vi.hoisted(() => ({
  captured: [] as Array<{ method: string; args: unknown[] }>,
}));

/**
 * Chainable PostgREST stub that records every filter applied, so the test can
 * assert on the QUERY rather than on a hand-filtered row set.
 */
function makeChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      captured.push({ method, args });
      return chain;
    };
  chain.select = record("select");
  chain.eq = record("eq");
  chain.is = record("is");
  chain.not = record("not");
  chain.update = record("update");
  chain.or = record("or");
  chain.lt = record("lt");
  // Terminal: awaiting the builder resolves to the rows.
  chain.then = (ok: (v: { data: unknown[] }) => void) => {
    ok({ data: rows });
    return Promise.resolve();
  };
  return chain;
}

let rows: unknown[] = [];

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: { from: () => makeChain(rows) },
}));
vi.mock("../../src/lib/price-runner.js", () => ({
  savePricePattern: vi.fn(),
  clearPricePatternCache: vi.fn(),
}));
vi.mock("../../src/lib/deepseek.js", () => ({ callDeepSeekPrice: vi.fn() }));

// The re-ask cutoff is now minus PRICE_ASK_TTL_DAYS (30), so the clock is held
// at 03:00 SGT on 22 Dec 2026.
const NOW = new Date("2026-12-21T19:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.clearAllMocks();
  captured.length = 0;
  rows = [];
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runPriceFix does not re-ask about events already asked", () => {
  it("filters the query on price_asked_at", async () => {
    rows = [];
    const { runPriceFix } = await import("../../src/lib/price-auto-fix.js");
    await runPriceFix();

    // The filter must be in the QUERY, not applied after fetching: the whole
    // point is to never hand these rows to DeepSeek. Never asked, or asked
    // more than 30 days ago.
    expect(captured.filter((c) => c.method === "or")).toEqual([
      {
        method: "or",
        args: ["price_asked_at.is.null,price_asked_at.lt.2026-11-21T19:00:00.000Z"],
      },
    ]);
  });

  it("still selects events that were never asked", async () => {
    // Sanity: the filter must not exclude the rows this function exists to fix.
    rows = [{ id: "e1", title: "Never asked", source: "sistic", raw_price_text: "From $48" }];
    const { callDeepSeekPrice } = await import("../../src/lib/deepseek.js");
    vi.mocked(callDeepSeekPrice).mockResolvedValue({ response: null, failure: null });
    const { runPriceFix } = await import("../../src/lib/price-auto-fix.js");
    const result = await runPriceFix();
    expect(callDeepSeekPrice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(callDeepSeekPrice).mock.calls[0].slice(0, 2)).toEqual(["sistic", "From $48"]);
    expect(result).toEqual({ fixed: 0 });
  });
});
