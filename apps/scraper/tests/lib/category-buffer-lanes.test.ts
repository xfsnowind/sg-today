/**
 * ONE category batch, not two lanes (changed 2026-11-14, owner's call).
 *
 * History. On 2026-08-11 the buffer split events into a "short" lane (the
 * mechanical anchor is already <= 3 words) and a "long" lane (DeepSeek proposes
 * an anchor), because asking for an anchor cost +40% total tokens on a 20-event
 * batch and ~95% of that was REASONING, paid once per call (BASE 3,238 vs 7,264
 * reasoning tokens). A mixed batch paid it for every event, so lanes were kept
 * homogeneous.
 *
 * On 2026-09-06 the category call started sending `thinking: {type:
 * "disabled"}`, and that measurement already showed the premium gone: 31 output
 * tokens/event with the anchor task vs 19 without. The split then cost more than
 * it saved: every run that had both kinds sent two calls — the 2026-11-14 digest
 * shows a 1-event batch at 595 tokens, nearly all of it the fixed prompt, next
 * to a 14-event batch at 2,402 — for ~12 output tokens per short event.
 *
 * So the buffer is one queue again. A batch asks for anchors when ANY of its
 * events needs one; a batch where none does still omits the anchor task.
 * processBatch keeps the mechanical anchor for short events (see
 * category-anchor-persist.test.ts), so what gets learned is unchanged.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockProcessBatch } = vi.hoisted(() => ({
  mockProcessBatch: vi.fn().mockResolvedValue({ fixed: 0, keywordsLearned: 0 }),
}));

vi.mock("../../src/lib/category/category-batch.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, processBatch: mockProcessBatch };
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import {
  enqueueSuspicious,
  flushAll,
  _resetBuffer,
  type BufferedSuspiciousEvent,
} from "../../src/lib/category/category-fix-buffer.js";

/** Anchor is 3 words: needs no anchor suggestion. */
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

/** Anchor is 7 words: needs an anchor suggestion. */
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

const batches = () => mockProcessBatch.mock.calls.map((c) => c[0] as BufferedSuspiciousEvent[]);

beforeEach(() => {
  vi.clearAllMocks();
  _resetBuffer();
  mockProcessBatch.mockResolvedValue({ fixed: 0, keywordsLearned: 0 });
});

describe("category buffer: one batch", () => {
  // CHANGED 2026-11-14: with two lanes, 19 short + 19 long sent nothing yet,
  // then two calls at flushAll. One queue fires at 20 combined.
  it("flushes at 20 events combined, whatever their anchors", async () => {
    for (let i = 0; i < 10; i++) {
      enqueueSuspicious(shortEvent(i));
      enqueueSuspicious(longEvent(i));
    }
    await flushAll();

    expect(batches()).toHaveLength(1);
    expect(batches()[0]).toHaveLength(20);
  });

  it("does not flush below 20 until flushAll", () => {
    for (let i = 0; i < 19; i++) enqueueSuspicious(i % 2 ? shortEvent(i) : longEvent(i));
    expect(mockProcessBatch).not.toHaveBeenCalled();
  });

  // CHANGED 2026-11-14: the 2026-11-14 digest's 1 + 14 split becomes one call.
  it("sends a run's residual as ONE batch, not one per anchor kind", async () => {
    enqueueSuspicious(shortEvent(0));
    for (let i = 0; i < 14; i++) enqueueSuspicious(longEvent(i));
    await flushAll();

    expect(batches()).toHaveLength(1);
    expect(batches()[0]).toHaveLength(15);
  });

  it("asks for anchors when any event in the batch needs one", async () => {
    enqueueSuspicious(shortEvent(0));
    enqueueSuspicious(longEvent(0));
    await flushAll();

    expect(mockProcessBatch.mock.calls[0][1]).toMatchObject({ learnAnchor: true });
  });

  it("still omits the anchor task when no event needs one", async () => {
    for (let i = 0; i < 5; i++) enqueueSuspicious(shortEvent(i));
    await flushAll();

    expect(mockProcessBatch.mock.calls[0][1]).toMatchObject({ learnAnchor: false });
  });

  it("judges by the anchor that will be learned, hyphens intact", async () => {
    // "Off-the-Beaten-Track Hike" is 2 whitespace-words: no anchor needed.
    enqueueSuspicious({
      id: "h1",
      source_id: "h1",
      title: "Off-the-Beaten-Track Hike",
      description: null,
      source: "meetup",
      category: ["others"],
    });
    await flushAll();

    expect(mockProcessBatch.mock.calls[0][1]).toMatchObject({ learnAnchor: false });
  });

  it("drains in arrival order and loses nothing: 25 → 20 + 5", async () => {
    for (let i = 0; i < 25; i++) enqueueSuspicious(i % 3 ? shortEvent(i) : longEvent(i));
    await flushAll();

    expect(batches().map((b) => b.length)).toEqual([20, 5]);
    const ids = batches().flatMap((b) => b.map((e) => e.id));
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
  });

  it("a failed batch does not drop the next batch's events", async () => {
    mockProcessBatch.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      fixed: 0,
      keywordsLearned: 0,
    });

    for (let i = 0; i < 21; i++) enqueueSuspicious(shortEvent(i));
    await expect(flushAll()).resolves.toBeUndefined();

    expect(mockProcessBatch).toHaveBeenCalledTimes(2);
    expect(batches()[1]).toHaveLength(1);
  });
});
