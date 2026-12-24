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
 *    bounds below track those figures. See
 *    `category-batch-thinking-disabled.test.ts` for the measurements and for why
 *    `reasoning_effort: "low"` is not a substitute.
 *
 * 2. A truncation must not lose the batch. The classifications are the point;
 *    the anchors are a bonus that buys future `category_keywords` rules. So a
 *    truncated anchor batch is re-asked WITHOUT the anchor task — the expensive
 *    half — rather than returning [] and leaving 20 events uncategorised (and
 *    uncached, so they would come back tomorrow and truncate again).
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

function results(n: number) {
  return { results: Array.from({ length: n }, (_, i) => ({ id: `db-${i}`, category: ["music"] })) };
}

const usage = (completion: number) => ({
  prompt: 2100,
  completion,
  total: 2100 + completion,
});

beforeEach(() => {
  resetStats();
  mockFetchWithUsage.mockReset();
  process.env.DEEPSEEK_API_KEY = "test-key";
  delete process.env.SKIP_DEEPSEEK;
});

describe("category batch output ceiling", () => {
  it("caps output per event and asks for MORE in the anchor lane", async () => {
    mockFetchWithUsage.mockResolvedValue({
      parsed: results(15),
      usage: usage(4000),
      attempts: 1,
      timedOut: false,
    });

    await processBatch(makeBatch(15), { learnAnchor: false });
    const plain = mockFetchWithUsage.mock.calls[0][0].max_tokens;

    mockFetchWithUsage.mockClear();
    await processBatch(makeBatch(15), { learnAnchor: true });
    const anchor = mockFetchWithUsage.mock.calls[0][0].max_tokens;

    // A ceiling at all — there was none, which is the whole defect.
    expect(plain).toBeGreaterThan(0);
    // Room for each lane's cost with real headroom, at the rates measured with
    // thinking DISABLED (19 plain / 31 anchor per event on 2026-09-06). The
    // earlier 292 and 1,220 figures were reasoning-era measurements and moved
    // ~2x within a week; see `category-batch-thinking-disabled.test.ts`.
    expect(plain).toBeGreaterThan(15 * 19);
    // The anchor lane still generates more per event, which is why one shared
    // number cannot serve both.
    expect(anchor).toBeGreaterThan(15 * 31);
    expect(anchor).toBeGreaterThan(plain);
  });

  it("leaves a full 20-event plain batch room to finish", async () => {
    mockFetchWithUsage.mockResolvedValue({
      parsed: results(20),
      usage: usage(5900),
      attempts: 1,
      timedOut: false,
    });

    await processBatch(makeBatch(20), { learnAnchor: false });

    // 20 x 19 = 380, at the thinking-disabled rate. A ceiling below that would
    // silently destroy the biggest batches the orchestrator sends.
    //
    // This bound has now been wrong twice for the same reason: it read `> 5840`
    // (20 x 292) while production truncated at 663/event, then `> 13,260` while
    // the real cost was 19/event. Both times it tracked a REASONING measurement,
    // which moved ~2x in a week. Sized against a non-thinking answer it is a
    // bound on a fixed-shape JSON row instead of a bet on deliberation.
    expect(mockFetchWithUsage.mock.calls[0][0].max_tokens).toBeGreaterThan(20 * 19);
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
    expect(stats.token_usage_by_source["category-batch"].category!.reasoning).toBe(465);
    expect(stats.total_tokens.reasoning).toBe(465);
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
