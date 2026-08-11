/**
 * Two batch lanes, split by whether the mechanical anchor is already short
 * enough to reuse.
 *
 * Why (measured against the real API, 2026-08-11): asking for an anchor costs
 * **+40% total tokens** on a 20-event batch, and `completion_tokens_details`
 * shows almost all of it is REASONING, not output text — BASE 4,054 completion =
 * 3,238 reasoning + ~478 JSON, versus 8,234 = 7,264 reasoning + ~625 JSON. The
 * anchor strings themselves are only ~150 tokens; the rest is the model
 * deliberating about which words are reusable.
 *
 * A per-event gate INSIDE one prompt ("only these ids need an anchor") measured
 * WORSE than asking for all of them (+120%/+75% vs +53%/+88%) — the exemption
 * list is one more thing to reason about, and it returned fewer anchors (12-13 vs
 * 16-17). And a gate cannot help a mixed batch anyway: 0 of 30 production batches
 * are fully short, so the instruction block would ship every time.
 *
 * Partitioning fixes exactly that. A batch of only-short-anchor events carries NO
 * anchor instruction and pays NO anchor reasoning; 27.7% of the 581 suspicious
 * production events qualify. Each lane fills to 20 on its own so batch efficiency
 * (the whole reason this buffer exists) is preserved per lane.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockProcessBatch } = vi.hoisted(() => ({
  mockProcessBatch: vi.fn().mockResolvedValue({ fixed: 0, keywordsLearned: 0 }),
}));

vi.mock("../../src/lib/category-fix.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, processBatch: mockProcessBatch };
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import {
  enqueueSuspicious,
  flushAll,
  _resetBuffer,
  type BufferedSuspiciousEvent,
} from "../../src/lib/category-fix-buffer.js";

/** Anchor is 3 words → short lane. */
function shortEvent(n: number): BufferedSuspiciousEvent {
  return {
    id: `s${n}`,
    source_id: `s${n}`,
    title: `Morning Exercise ${n}`,
    description: null,
    source: "onepa",
    category: ["others"],
  };
}

/** Anchor is 7 words → long lane. */
function longEvent(n: number): BufferedSuspiciousEvent {
  return {
    id: `l${n}`,
    source_id: `l${n}`,
    title: `Make Friends At The International Culture Exchange ${n}`,
    description: null,
    source: "meetup",
    category: ["others"],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetBuffer();
  mockProcessBatch.mockResolvedValue({ fixed: 0, keywordsLearned: 0 });
});

describe("category buffer lanes", () => {
  it("does not flush a lane until IT alone reaches 20", async () => {
    // 19 short + 19 long = 38 events. A single shared buffer would have fired
    // one batch at 20; two lanes must not.
    for (let i = 0; i < 19; i++) enqueueSuspicious(shortEvent(i));
    for (let i = 0; i < 19; i++) enqueueSuspicious(longEvent(i));
    expect(mockProcessBatch).not.toHaveBeenCalled();
  });

  it("flushes the short lane at 20 without waiting for the long lane", async () => {
    for (let i = 0; i < 20; i++) enqueueSuspicious(shortEvent(i));
    enqueueSuspicious(longEvent(0));
    await flushAll();

    const batches = mockProcessBatch.mock.calls.map((c) => c[0] as BufferedSuspiciousEvent[]);
    const twenty = batches.find((b) => b.length === 20);
    expect(twenty).toBeDefined();
    expect(twenty!.every((e) => e.id.startsWith("s"))).toBe(true);
  });

  it("never mixes lanes inside one batch — that is what makes the saving real", async () => {
    for (let i = 0; i < 25; i++) {
      enqueueSuspicious(shortEvent(i));
      enqueueSuspicious(longEvent(i));
    }
    await flushAll();

    for (const call of mockProcessBatch.mock.calls) {
      const batch = call[0] as BufferedSuspiciousEvent[];
      const kinds = new Set(batch.map((e) => e.id[0]));
      expect(kinds.size).toBe(1);
    }
  });

  it("tells processBatch whether the batch needs anchors", async () => {
    for (let i = 0; i < 20; i++) enqueueSuspicious(longEvent(i));
    await flushAll();

    const [, opts] = mockProcessBatch.mock.calls[0];
    expect(opts).toMatchObject({ learnAnchor: true });
  });

  it("marks the short lane as NOT needing anchors", async () => {
    for (let i = 0; i < 20; i++) enqueueSuspicious(shortEvent(i));
    await flushAll();

    const [, opts] = mockProcessBatch.mock.calls[0];
    expect(opts).toMatchObject({ learnAnchor: false });
  });

  it("flushAll drains both lanes, losing nothing", async () => {
    for (let i = 0; i < 7; i++) enqueueSuspicious(shortEvent(i));
    for (let i = 0; i < 5; i++) enqueueSuspicious(longEvent(i));
    await flushAll();

    const seen = mockProcessBatch.mock.calls.flatMap((c) =>
      (c[0] as BufferedSuspiciousEvent[]).map((e) => e.id),
    );
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
  });

  it("routes by the anchor that will actually be learned, hyphens intact", async () => {
    // "Off-the-Beaten-Track Hike" is 2 whitespace-words, so it belongs in the
    // short lane — but only now that the hyphen strip is fixed. Before that fix
    // its anchor was "off", which is a different (and broken) short anchor.
    enqueueSuspicious({
      id: "h1",
      source_id: "h1",
      title: "Off-the-Beaten-Track Hike",
      description: null,
      source: "meetup",
      category: ["others"],
    });
    await flushAll();

    const [batch, opts] = mockProcessBatch.mock.calls[0];
    expect((batch as BufferedSuspiciousEvent[])[0].id).toBe("h1");
    expect(opts).toMatchObject({ learnAnchor: false });
  });

  it("partitions by anchor length regardless of enqueue order", async () => {
    // Interleaved arrival is the normal case (upsertEvents enqueues in scrape
    // order), so the split must not depend on ordering.
    for (let i = 0; i < 20; i++) {
      enqueueSuspicious(longEvent(i));
      if (i % 2 === 0) enqueueSuspicious(shortEvent(i));
    }
    await flushAll();

    for (const [batch, opts] of mockProcessBatch.mock.calls) {
      const events = batch as BufferedSuspiciousEvent[];
      const isLong = events[0].id.startsWith("l");
      expect(events.every((e) => e.id.startsWith(isLong ? "l" : "s"))).toBe(true);
      expect(opts).toMatchObject({ learnAnchor: isLong });
    }
  });

  it("a lane error does not drop the other lane's events", async () => {
    mockProcessBatch.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      fixed: 0,
      keywordsLearned: 0,
    });

    for (let i = 0; i < 3; i++) enqueueSuspicious(shortEvent(i));
    for (let i = 0; i < 3; i++) enqueueSuspicious(longEvent(i));
    await expect(flushAll()).resolves.toBeUndefined();

    expect(mockProcessBatch).toHaveBeenCalledTimes(2);
  });
});
