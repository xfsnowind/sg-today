import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({ callDeepSeekPrice: vi.fn() }));
vi.mock("../../src/lib/price/price-runner.js", () => ({
  savePricePattern: vi.fn(),
  clearPricePatternCache: vi.fn(),
}));

import { processPriceAutoFix, runPriceFix } from "../../src/lib/price/price-auto-fix.js";
import { callDeepSeekPrice } from "../../src/lib/deepseek/deepseek.js";
import { savePricePattern, clearPricePatternCache } from "../../src/lib/price/price-runner.js";

/** The call came back with this answer (null: no call was made). */
function answerWith(response: Awaited<ReturnType<typeof callDeepSeekPrice>>["response"]) {
  vi.mocked(callDeepSeekPrice).mockResolvedValue({ response });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("processPriceAutoFix", () => {
  it("resolves with rule saved active when reusable + confidence >= 80", async () => {
    answerWith({
      extracted: { min: 25, max: 50, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "stb_tickets_from",
        regex_pattern: "tickets?\\s+from\\s+\\$\\d+",
        extract_function: "return null;",
        examples: ["Tickets from $25"],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("visitsg", "Tickets from $25 to $50");

    expect(result.resolved).toBe(true);
    expect(result.price).toEqual({ min: 25, max: 50, currency: "SGD", isFree: false });
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSavedActive).toBe(true);
    expect(savePricePattern).toHaveBeenCalledWith(
      "visitsg",
      expect.objectContaining({ pattern_name: "stb_tickets_from" }),
      { is_active: true },
    );
  });

  it("resolves with rule saved INACTIVE when one-off (is_reusable=false) but confidence ≥ 80", async () => {
    answerWith({
      extracted: { min: 25, max: 25, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: {
        pattern_name: "one_off",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("mandai", "$25 per pax");

    expect(result.resolved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(savePricePattern).toHaveBeenCalledWith(
      "mandai",
      expect.objectContaining({ pattern_name: "one_off" }),
      { is_active: false },
    );
  });

  it("resolves event but saves rule INACTIVE when 70 ≤ confidence < 80", async () => {
    answerWith({
      extracted: { min: 12, max: 25, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 72,
      rule: {
        pattern_name: "low_conf",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("visitsg", "ambiguous price text");

    expect(result.resolved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(savePricePattern).toHaveBeenCalledWith(
      "visitsg",
      expect.objectContaining({ pattern_name: "low_conf" }),
      { is_active: false },
    );
  });

  it("does NOT resolve and does NOT save when confidence < 70", async () => {
    answerWith({
      extracted: { min: 0, max: 0, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 50,
      rule: null,
    });

    const result = await processPriceAutoFix("visitsg", "very vague");

    expect(result.resolved).toBe(false);
    expect(result.ruleSaved).toBe(false);
    expect(savePricePattern).not.toHaveBeenCalled();
  });

  it("resolves but skips saveRule when DeepSeek didn't propose one", async () => {
    answerWith({
      extracted: { min: 100, max: 100, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processPriceAutoFix("visitsg", "anything");

    expect(result.resolved).toBe(true);
    expect(result.ruleSaved).toBe(false);
    expect(savePricePattern).not.toHaveBeenCalled();
  });

  it("captures saveRule throw without breaking resolved status", async () => {
    answerWith({
      extracted: { min: 25, max: 25, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "broken",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockRejectedValue(new Error("RLS denied write"));

    const result = await processPriceAutoFix("visitsg", "Tickets from $25");

    expect(result.resolved).toBe(true);
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toContain("RLS denied write");
  });

  it("returns resolved=false when DeepSeek returns null", async () => {
    answerWith(null);

    const result = await processPriceAutoFix("visitsg", "anything");

    expect(result.resolved).toBe(false);
    expect(result.deepseekResponse).toBeNull();
  });
});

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
describe("runPriceFix does not re-ask about events already asked", () => {
  // The re-ask cutoff is now minus PRICE_ASK_TTL_DAYS (30), so the clock is held
  // at 03:00 SGT on 22 Dec 2026: the cutoff is 2026-11-21T19:00:00.000Z.
  const NOW = new Date("2026-12-21T19:00:00.000Z");
  const env = { key: process.env.DEEPSEEK_API_KEY, skip: process.env.SKIP_DEEPSEEK };

  /** A row runPriceFix reads: active, not free, no price, a price snippet. */
  function priceless(id: string, raw_price_text: string, price_asked_at: string | null) {
    return {
      id,
      title: id,
      source: "sistic",
      status: "active",
      is_free: false,
      price_min: null,
      raw_price_text,
      price_asked_at,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.SKIP_DEEPSEEK;
    vi.mocked(callDeepSeekPrice).mockResolvedValue({ response: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (env.key === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = env.key;
    if (env.skip !== undefined) process.env.SKIP_DEEPSEEK = env.skip;
  });

  it("filters the query on price_asked_at", async () => {
    // Never asked, or asked more than 30 days ago. The filter must be in the
    // QUERY, not applied after fetching: the whole point is to never hand these
    // rows to DeepSeek, and a read capped at db-max-rows (2 here) that a
    // post-fetch filter thins out would fill with rows asked about recently.
    db.reset({
      events: [
        priceless("asked-yesterday", "From $10", "2026-12-21T00:00:00.000Z"),
        priceless("asked-at-the-cutoff", "From $20", "2026-11-21T19:00:00.000Z"),
        priceless("asked-in-october", "From $30", "2026-10-15T00:00:00.000Z"),
        priceless("never-asked", "From $48", null),
      ],
    });
    db.maxRows = 2;

    await runPriceFix();

    expect(vi.mocked(callDeepSeekPrice).mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ["sistic", "From $30"],
      ["sistic", "From $48"],
    ]);
  });

  it("asks only about the sources it is given (#445)", async () => {
    db.reset({
      events: [
        priceless("a", "From $30", null),
        { ...priceless("b", "From $48", null), source: "visitsg" },
      ],
    });
    await runPriceFix(new Set(["visitsg"]));
    expect(vi.mocked(callDeepSeekPrice).mock.calls.map((c) => c[0])).toEqual(["visitsg"]);
  });

  it("still selects events that were never asked", async () => {
    // Sanity: the filter must not exclude the rows this function exists to fix.
    db.reset({ events: [priceless("e1", "From $48", null)] });
    answerWith({
      extracted: { min: 48, max: 48, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await runPriceFix();

    expect(vi.mocked(callDeepSeekPrice).mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ["sistic", "From $48"],
    ]);
    expect(result).toEqual({ fixed: 1, failedWrites: 0 });
    expect(db.rows("events")).toEqual([
      {
        ...priceless("e1", "From $48", null),
        price_min: 48,
        price_max: 48,
        currency: "SGD",
      },
    ]);
  });
});

/**
 * #284: `runPriceFix` read its candidates in one unpaged select, which PostgREST
 * clamps at db-max-rows (1000, the fake does too); it dropped the read's
 * `error`, so a failed read printed "No events need price fix"; and it counted
 * a row as fixed without reading the UPDATE's `error`.
 */
describe("runPriceFix reads every candidate and reports what failed (#284)", () => {
  const env = { key: process.env.DEEPSEEK_API_KEY, skip: process.env.SKIP_DEEPSEEK };
  const lines: string[] = [];

  function candidates(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      id: `ev-${String(i).padStart(4, "0")}`,
      title: `Event ${i}`,
      source: "visitsg",
      status: "active",
      is_free: false,
      price_min: null,
      raw_price_text: "Tickets from $25",
      price_asked_at: null,
    }));
  }

  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.SKIP_DEEPSEEK;
    lines.length = 0;
    vi.spyOn(console, "log").mockImplementation((...a) => void lines.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a) => void lines.push(a.join(" ")));
    answerWith({
      extracted: { min: 25, max: 25, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (env.key === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = env.key;
    if (env.skip !== undefined) process.env.SKIP_DEEPSEEK = env.skip;
  });

  it("reads and fixes every candidate past the 1000-row clamp", async () => {
    db.reset({ events: candidates(1500) });

    const result = await runPriceFix();

    expect(callDeepSeekPrice).toHaveBeenCalledTimes(1500);
    expect(result).toEqual({ fixed: 1500, failedWrites: 0 });
    expect(db.rows("events").filter((r) => r.price_min === null)).toEqual([]);
  });

  // A server whose db-max-rows is below the page size answers each page short,
  // so the next page has to start after the rows received, not a page later.
  it("reads every candidate when the server clamps below the page size", async () => {
    db.reset({ events: candidates(1500) });
    db.maxRows = 400;

    await runPriceFix();

    expect(callDeepSeekPrice).toHaveBeenCalledTimes(1500);
  });

  it("stops on a failed read, says why, and does not report 'nothing to fix'", async () => {
    db.reset({ events: candidates(3) });
    db.fault = (req) => (req.op === "select" ? { error: { message: "JWT expired" } } : undefined);

    const result = await runPriceFix();

    expect(result).toEqual({ readError: "JWT expired" });
    expect(callDeepSeekPrice).not.toHaveBeenCalled();
    expect(lines.join("\n")).toMatch(/JWT expired/);
    expect(lines.join("\n")).not.toMatch(/No events need price fix/);
  });

  it("stops when a later page fails, before asking about the first page", async () => {
    db.reset({ events: candidates(1500) });
    db.fault = (req) => (req.n === 2 ? { error: { message: "statement timeout" } } : undefined);

    const result = await runPriceFix();

    expect(result).toEqual({ readError: "statement timeout" });
    expect(callDeepSeekPrice).not.toHaveBeenCalled();
  });

  // An empty body (a gateway 504) gives `message: ""`, so the status names it (#238).
  it("names the HTTP status when the read error has no message", async () => {
    db.reset({ events: candidates(3) });
    db.fault = (req) => (req.op === "select" ? { error: { message: "" }, status: 504 } : undefined);

    expect(await runPriceFix()).toEqual({ readError: "HTTP 504" });
  });

  it("counts a row whose price write failed as failed, not fixed, and prints why", async () => {
    db.reset({ events: candidates(3) });
    db.fault = (req) =>
      req.op === "update"
        ? { error: { message: "canceling statement due to statement timeout" } }
        : undefined;

    const result = await runPriceFix();

    expect(result).toEqual({ fixed: 0, failedWrites: 3 });
    expect(db.rows("events").filter((r) => r.price_min !== null)).toEqual([]);
    const errors = vi.mocked(console.error).mock.calls.map((c) => c.join(" "));
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/ev-0000/);
    expect(errors[0]).toMatch(/canceling statement due to statement timeout/);
    expect(lines.join("\n")).not.toMatch(/→/);
    expect(clearPricePatternCache).not.toHaveBeenCalled();
  });
});
