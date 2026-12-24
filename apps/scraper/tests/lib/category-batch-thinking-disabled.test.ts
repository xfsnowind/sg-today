/**
 * The category batch asks DeepSeek to CLASSIFY, not to deliberate — so it sends
 * `thinking: {type: "disabled"}`, and the ceiling is sized for the answer rather
 * than for a chain of thought.
 *
 * `deepseek-flash` (formerly `deepseek-v4-flash`) runs thinking mode BY DEFAULT, and `temperature` is
 * ignored while thinking is on (per DeepSeek's Thinking Mode guide). So the
 * `temperature: 0.1` this call has always sent was inert, and nothing bounded
 * the model's reasoning volume. That is what made the bill drift without any
 * prompt change:
 *
 *   2026-08-31  anchor lane  ~727 output tokens/event
 *   2026-09-05  anchor lane  ~1,274
 *   2026-09-06  anchor lane  ~1,382   plain lane ~714 -> TRUNCATED
 *
 * The plain lane doubled too, and it carries no anchor task at all, which rules
 * out the prompt as the cause: the reasoning budget itself moved, server-side,
 * behind a floating `deepseek-v4-flash` tag. Chasing it with ever-higher
 * ceilings is unwinnable — 600 was raised to 1400 and would have needed raising
 * again.
 *
 * Measured 2026-09-06 against the REAL SYSTEM_PROMPT and the production
 * `CATEGORY_IDS` filter, thinking disabled vs the thinking-on baseline:
 *
 *   lane     baseline out/ev   disabled out/ev   valid   illegal cats   bad anchors
 *   anchor   889               31   (-96.5%)     10/10   none           0
 *   plain    394               19   (-95.2%)      6/6    none           0
 *
 * Quality held or improved ("A Bridge to the Classics: Captive Queens" went
 * ["music"] -> ["arts"]; the MOUNTBATTEN anchor went "HANDS SESSION" ->
 * "STEADY HANDS"). `reasoning_effort: "low"` was measured too and is NOT a
 * substitute: 699 out/event against the baseline's 700, because DeepSeek maps
 * `low -> low`, which is still real reasoning.
 *
 * Date and occurrence calls deliberately still think — they do relative-date
 * and cross-month arithmetic, which is not the same kind of task, and they were
 * not measured here.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { upsertReply } from "../helpers/upsert-reply.js";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      update: vi.fn().mockImplementation(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
      upsert: () => upsertReply(),
    })),
  },
}));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek-category-cache.js", () => ({
  putCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
  getCachedDeepSeekCategory: vi.fn().mockResolvedValue(null),
  invalidateCachedDeepSeekCategory: vi.fn().mockResolvedValue(undefined),
}));

const { mockFetchWithUsage } = vi.hoisted(() => ({ mockFetchWithUsage: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  fetchDeepSeekJson: vi.fn(),
  fetchDeepSeekJsonWithUsage: mockFetchWithUsage,
  sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
  UNTRUSTED_NOTE: "",
  callDeepSeek: vi.fn(),
  callDeepSeekPrice: vi.fn(),
}));

import { processBatch } from "../../src/lib/category/category-batch.js";
import { getStats, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";

/** Output tokens/event measured on 2026-09-06 with thinking disabled. */
const MEASURED = { plain: 19, anchor: 31 };

function makeBatch(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `db-${i}`,
    source_id: `ev-${i}`,
    title: `Event ${i}`,
    description: null,
    source: "onepa",
    category: ["others"],
    is_free: false,
  }));
}

beforeEach(() => {
  resetStats();
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
  mockFetchWithUsage.mockReset();
  mockFetchWithUsage.mockResolvedValue({
    parsed: { results: [] },
    usage: { prompt: 500, completion: 200, total: 700 },
    attempts: 1,
    timedOut: false,
  });
});

describe("category batch disables thinking", () => {
  it("sends thinking disabled on the plain lane", async () => {
    await processBatch(makeBatch(5), { learnAnchor: false });
    expect(mockFetchWithUsage.mock.calls[0][0].thinking).toEqual({ type: "disabled" });
  });

  it("sends thinking disabled on the anchor lane too", async () => {
    await processBatch(makeBatch(5), { learnAnchor: true });
    expect(mockFetchWithUsage.mock.calls[0][0].thinking).toEqual({ type: "disabled" });
  });

  it("does not send reasoning_effort, which cannot combine with disabled thinking", async () => {
    await processBatch(makeBatch(5), { learnAnchor: true });
    // DeepSeek rejects `thinking.type: disabled` together with reasoning_effort,
    // and `low` measured at 699 out/event anyway — no saving, just a 400 risk.
    expect(mockFetchWithUsage.mock.calls[0][0].reasoning_effort).toBeUndefined();
  });
});

describe("category ceilings are sized for a non-thinking answer", () => {
  it("gives the plain lane ~10x its measured per-event cost", async () => {
    await processBatch(makeBatch(20), { learnAnchor: false });
    const cap = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;

    // 10x of 19 = 190/event. Generous against a measured answer, and still ~70x
    // smaller than the 28,500 the thinking-era ceiling needed for 20 events.
    expect(cap).toBeGreaterThan(20 * MEASURED.plain);
    expect(cap).toBeLessThan(20 * MEASURED.plain * 15);
  });

  it("gives the anchor lane ~10x its measured per-event cost", async () => {
    await processBatch(makeBatch(20), { learnAnchor: true });
    const cap = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;

    expect(cap).toBeGreaterThan(20 * MEASURED.anchor);
    expect(cap).toBeLessThan(20 * MEASURED.anchor * 15);
  });

  it("still costs more per event in the anchor lane than the plain lane", async () => {
    await processBatch(makeBatch(10), { learnAnchor: false });
    const plain = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;
    mockFetchWithUsage.mockClear();
    await processBatch(makeBatch(10), { learnAnchor: true });
    const anchor = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;

    expect(anchor).toBeGreaterThan(plain);
  });

  it("leaves every batch size the lane can emit clear of its measured cost", async () => {
    for (const n of [1, 4, 8, 13, 15, 19, 20]) {
      const caps: number[] = [];
      for (const learnAnchor of [false, true]) {
        mockFetchWithUsage.mockClear();
        await processBatch(makeBatch(n), { learnAnchor });
        const cap = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;
        expect(cap).toBeGreaterThan(n * (learnAnchor ? MEASURED.anchor : MEASURED.plain));
        caps.push(cap);
      }
      expect(caps[1], `anchor lane, ${n} events`).toBeGreaterThan(caps[0]);
    }
  });
});

/**
 * The category batch had NO output ceiling, and a ceiling alone would have
 * broken it.
 *
 * 506e323b capped the date path on 2026-09-04 after one event produced 10,750
 * completion tokens for nothing. The category path was left uncapped, and the
 * next day's digest shows what that costs: two batches, `in 3,413 / out 20,929`
 * together, of which batch 2 (15 events, anchor lane) accounts for 20,434 total
 * — at least 17,021 of it output. Since the two batches' inputs sum to 3,413, a
 * retry is arithmetically impossible (a second attempt alone would have needed
 * more prompt tokens than both batches used), so that was ONE generation of
 * ~18,300 output tokens. 86% of the day's entire output bill.
 *
 * Two things this pins, because the obvious fix is a trap:
 *
 * 1. The ceiling has to be PER EVENT and lane-aware. Measured per-event output
 *    on 2026-09-05: ~292 in the plain lane (batch 1: 9 events), ~1,220 in the
 *    anchor lane (batch 2: 15 events) — the ~4x that `partitionAnchorBatches`
 *    exists to contain. A flat ceiling that looks generous next to the plain
 *    lane (say 2,000) would truncate every full plain batch of 20, destroying
 *    twenty classifications at a time. That is the fix introducing the bug.
 *
 *    Those two numbers each came from a SINGLE batch, and 2026-09-06 revised
 *    both upward — >=663 plain, ~1,319 anchor — after which the plain lane
 *    truncated an 8-event batch in production. That is the real lesson: while
 *    thinking mode is on, per-event cost is a moving target (727 -> 1,274 ->
 *    1,382 across three days with NO prompt change), so no ceiling calibrated
 *    against it stays correct.
 *
 *    The batch now sends `thinking: {type: "disabled"}` and costs 19 (plain) /
 *    31 (anchor) output tokens per event, with the ceilings at 190/310 — ~10x
 *    a bounded, fixed-shape answer rather than a bet on deliberation. The
 *    bounds above track those figures.
 *
 * 2. A truncation must not lose the batch. The classifications are the point;
 *    the anchors are a bonus that buys future `category_keywords` rules. So a
 *    truncated anchor batch is re-asked WITHOUT the anchor task — the expensive
 *    half — rather than returning [] and leaving 20 events uncategorised (and
 *    uncached, so they would come back tomorrow and truncate again).
 */
describe("category batch output ceiling", () => {
  function results(n: number) {
    return {
      results: Array.from({ length: n }, (_, i) => ({ id: `db-${i}`, category: ["music"] })),
    };
  }

  const usage = (completion: number) => ({
    prompt: 2100,
    completion,
    total: 2100 + completion,
  });

  it("re-asks without the anchor task when the anchor batch truncates", async () => {
    mockFetchWithUsage
      .mockResolvedValueOnce({
        parsed: null,
        usage: usage(30000),
        attempts: 1,
        timedOut: false,
        failure: "truncated",
      })
      .mockResolvedValueOnce({
        parsed: results(15),
        usage: usage(4400),
        attempts: 1,
        timedOut: false,
      });

    const out = await processBatch(makeBatch(15), { learnAnchor: true });

    expect(mockFetchWithUsage).toHaveBeenCalledTimes(2);
    // The retry drops the anchor half of the prompt — that is what makes it fit.
    const firstPrompt = mockFetchWithUsage.mock.calls[0][0].messages[1].content;
    const retryPrompt = mockFetchWithUsage.mock.calls[1][0].messages[1].content;
    expect(firstPrompt).toContain("anchor");
    expect(retryPrompt).not.toContain("anchor");
    // The classifications survive; only the anchors are given up.
    expect(out.fixed).toBe(15);

    // ONE digest row, billed for both generations, and marked so a reader can
    // see why it cost 34,400 output tokens.
    const stats = getStats();
    const call = stats.calls!.find((c) => c.kind === "category")!;
    expect(call.usage!.completion).toBe(34400);
    expect(call.outcome).toBe("resolved");
    expect(call.retried_without_anchor).toBe(true);
    expect(call.anchor_lane).toBe(true);
  });

  it("keeps the reasoning count of both generations when an anchor batch is re-asked", async () => {
    // A truncation on this thinking-disabled call most likely means thinking
    // came back on, and `usage.reasoning` is the reading that shows it (#77).
    mockFetchWithUsage
      .mockResolvedValueOnce({
        parsed: null,
        usage: { ...usage(465), reasoning: 440 },
        attempts: 1,
        timedOut: false,
        failure: "truncated",
      })
      .mockResolvedValueOnce({
        parsed: results(15),
        usage: { ...usage(285), reasoning: 25 },
        attempts: 1,
        timedOut: false,
      });

    await processBatch(makeBatch(15), { learnAnchor: true });

    const stats = getStats();
    const call = stats.calls!.find((c) => c.kind === "category")!;
    expect(call.retried_without_anchor).toBe(true);
    expect(call.usage!.reasoning).toBe(465);
    expect(stats.token_usage_by_source?.["category-batch"].category!.reasoning).toBe(465);
    expect(stats.total_tokens?.reasoning).toBe(465);
  });

  it("does not re-ask a truncated PLAIN batch — there is nothing left to drop", async () => {
    mockFetchWithUsage.mockResolvedValue({
      parsed: null,
      usage: usage(12500),
      attempts: 1,
      timedOut: false,
      failure: "truncated",
    });

    const out = await processBatch(makeBatch(20), { learnAnchor: false });

    expect(mockFetchWithUsage).toHaveBeenCalledTimes(1);
    expect(out.fixed).toBe(0);
    // Visible as a truncation, not as a generic failure: the ceiling or
    // BATCH_SIZE is the thing to look at.
    const call = getStats().calls!.find((c) => c.kind === "category")!;
    expect(call.outcome).toBe("truncated");
  });

  it("records which lane a batch was, so the 4x cost gap is visible", async () => {
    mockFetchWithUsage.mockResolvedValue({
      parsed: results(9),
      usage: usage(2600),
      attempts: 1,
      timedOut: false,
    });

    await processBatch(makeBatch(9), { learnAnchor: false });

    const call = getStats().calls!.find((c) => c.kind === "category")!;
    // 2026-09-05 printed two category rows a reader could not tell apart, one
    // of which cost 5x the other for 1.7x the events.
    expect(call.anchor_lane).toBe(false);
    expect(call.retried_without_anchor).toBeUndefined();
  });
});
