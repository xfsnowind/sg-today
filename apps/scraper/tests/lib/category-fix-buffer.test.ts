import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      upsert: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
  },
}));

// Mock processBatch so the buffer tests don't have to deal with DeepSeek +
// Supabase ceremony. The buffer's behaviour is independent of what
// processBatch does internally. `vi.hoisted` is required because vi.mock
// is itself hoisted above any plain `const`.
const { processBatchMock } = vi.hoisted(() => ({
  processBatchMock: vi.fn(async (_events: unknown[], _options?: unknown) => ({
    fixed: 0,
    keywordsLearned: 0,
  })),
}));

vi.mock("../../src/lib/category/category-batch.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../src/lib/category/category-batch.js")>();
  return { ...orig, processBatch: processBatchMock };
});

import {
  enqueueSuspicious,
  flushAll,
  _resetBuffer,
  type BufferedSuspiciousEvent,
} from "../../src/lib/category/category-fix-buffer.js";

function makeEvent(id: string, source = "sistic"): BufferedSuspiciousEvent {
  return {
    id,
    title: `Event ${id}`,
    description: null,
    source,
    category: ["others"],
    is_free: false,
  };
}

describe("category-fix-buffer", () => {
  beforeEach(() => {
    processBatchMock.mockClear();
    _resetBuffer();
  });

  afterEach(() => {
    _resetBuffer();
  });

  it("enqueueSuspicious accumulates without flushing below batch size", async () => {
    for (let i = 0; i < 5; i++) {
      enqueueSuspicious(makeEvent(`e${i}`));
    }
    // Yield to the event loop so any pending promises settle
    await new Promise((r) => setImmediate(r));

    expect(processBatchMock).not.toHaveBeenCalled();
  });

  it("flushAll on empty buffer is a no-op", async () => {
    await flushAll();
    expect(processBatchMock).not.toHaveBeenCalled();
  });

  it("flushAll waits for in-flight flush AND drains residual buffer", async () => {
    // Each call gets its own resolver so we can release them independently
    const resolvers: Array<() => void> = [];
    processBatchMock.mockImplementation(
      () =>
        new Promise<{ fixed: number; keywordsLearned: number }>((resolve) => {
          resolvers.push(() => resolve({ fixed: 0, keywordsLearned: 0 }));
        }),
    );

    // Hit batch=20 to start an in-flight flush (calls processBatch once)
    for (let i = 0; i < 20; i++) enqueueSuspicious(makeEvent(`e${i}`));
    // Add 5 more after auto-flush kicked off
    for (let i = 20; i < 25; i++) enqueueSuspicious(makeEvent(`e${i}`));

    const flushPromise = flushAll();

    // Auto-resolve every batch as it gets registered. We poll because
    // processBatch is awaited inside flush(), so resolvers grow over time.
    const releaseLoop = (async () => {
      let lastReleased = 0;
      // Bounded loop: in practice we expect 2 batches total
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setImmediate(r));
        while (lastReleased < resolvers.length) {
          resolvers[lastReleased]();
          lastReleased++;
        }
        if (lastReleased >= 2) break;
      }
    })();

    await Promise.all([flushPromise, releaseLoop]);

    // Should fire twice: 1 batch of 20 + 1 batch of 5
    expect(processBatchMock).toHaveBeenCalledTimes(2);
    expect(processBatchMock.mock.calls[0][0]).toHaveLength(20);
    expect(processBatchMock.mock.calls[1][0]).toHaveLength(5);
  });

  it("processBatch errors don't poison the buffer; subsequent flushes work", async () => {
    processBatchMock.mockRejectedValueOnce(new Error("DeepSeek 500"));

    for (let i = 0; i < 20; i++) enqueueSuspicious(makeEvent(`e${i}`));
    await flushAll();
    expect(processBatchMock).toHaveBeenCalledTimes(1);

    // Now enqueue more and flush — should succeed
    processBatchMock.mockResolvedValueOnce({ fixed: 1, keywordsLearned: 1 });
    for (let i = 20; i < 23; i++) enqueueSuspicious(makeEvent(`e${i}`));
    await flushAll();

    expect(processBatchMock).toHaveBeenCalledTimes(2);
    expect(processBatchMock.mock.calls[1][0]).toHaveLength(3);
  });
});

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
describe("category buffer: one batch", () => {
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

  const batches = () => processBatchMock.mock.calls.map((c) => c[0] as BufferedSuspiciousEvent[]);

  beforeEach(() => {
    processBatchMock.mockReset().mockResolvedValue({ fixed: 0, keywordsLearned: 0 });
    _resetBuffer();
  });

  // CHANGED 2026-11-14: with two lanes, 19 short + 19 long sent nothing yet,
  // then two calls at flushAll. One queue fires at 20 combined.
  it("flushes at 20 events combined, whatever their anchors", async () => {
    for (let i = 0; i < 10; i++) {
      enqueueSuspicious(shortEvent(i));
      enqueueSuspicious(longEvent(i));
    }
    // Before flushAll: a run that dies later has these answers.
    expect(batches().map((b) => b.length)).toEqual([20]);
    await flushAll();

    expect(batches()).toHaveLength(1);
  });

  // The run ends after flushAll, so a call it does not wait for is paid for and lost.
  it.each([
    ["the batch sent at the 20th event", 20, [20]],
    ["each of two batches, the first a slow one", 40, [20, 20]],
  ])("flushAll waits for the answer of %s", async (_, events, sizes) => {
    const answered: number[] = [];
    processBatchMock.mockImplementation(async (batch) => {
      const isFirst = processBatchMock.mock.calls.length === 1;
      await new Promise((resolve) => setTimeout(resolve, isFirst ? 20 : 0));
      answered.push(batch.length);
      return { fixed: 0, keywordsLearned: 0 };
    });

    for (let i = 0; i < events; i++) enqueueSuspicious(shortEvent(i));
    await flushAll();

    expect(answered).toEqual(sizes);
  });

  it("does not flush below 20 until flushAll", () => {
    for (let i = 0; i < 19; i++) enqueueSuspicious(i % 2 ? shortEvent(i) : longEvent(i));
    expect(processBatchMock).not.toHaveBeenCalled();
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

    expect(processBatchMock.mock.calls[0][1]).toMatchObject({ learnAnchor: true });
  });

  it("still omits the anchor task when no event needs one", async () => {
    for (let i = 0; i < 5; i++) enqueueSuspicious(shortEvent(i));
    await flushAll();

    expect(processBatchMock.mock.calls[0][1]).toMatchObject({ learnAnchor: false });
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

    expect(processBatchMock.mock.calls[0][1]).toMatchObject({ learnAnchor: false });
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
    processBatchMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      fixed: 0,
      keywordsLearned: 0,
    });

    for (let i = 0; i < 21; i++) enqueueSuspicious(shortEvent(i));
    await expect(flushAll()).resolves.toBeUndefined();

    expect(processBatchMock).toHaveBeenCalledTimes(2);
    expect(batches()[1]).toHaveLength(1);
  });

  // The log of the run is the only place that names them.
  it("logs how many events a failed batch had, and why it failed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    processBatchMock.mockRejectedValueOnce(new Error("boom"));

    for (let i = 0; i < 3; i++) enqueueSuspicious(shortEvent(i));
    await flushAll();
    const lines = error.mock.calls.map(String);
    error.mockRestore();

    expect(lines).toEqual([expect.stringMatching(/\b3 events\b.*boom/)]);
  });
});

describe("processBatch — autofix-buffer integration", () => {
  // Use a sub-describe with its own mocks so we don't disturb the
  // category-fix-buffer queue tests above. We need the REAL processBatch
  // here, not the mocked one. Reset modules + remock cleanly.
  beforeEach(async () => {
    vi.resetModules();
    vi.doUnmock("../../src/lib/category/category-batch.js");
    vi.doUnmock("../../src/lib/store/supabase.js");

    const { resetAutoFixBuffer } = await import("../../src/lib/autofix/autofix-buffer.js");
    resetAutoFixBuffer();

    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.SKIP_DEEPSEEK;
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("records CategoryFixItem with old/new categories when DeepSeek fixes a category", async () => {
    const fetchDeepSeekJsonMock = vi.fn().mockResolvedValue({
      results: [{ id: "evt-1", category: ["arts"] }],
    });
    const supabaseFromMock = vi.fn((table: string) => {
      if (table === "events") {
        return {
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      if (table === "category_keywords") {
        return {
          upsert: (rows: unknown[]) => ({ select: async () => ({ data: rows, error: null }) }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    });

    vi.doMock("../../src/lib/deepseek/deepseek.js", () => ({
      fetchDeepSeekJson: fetchDeepSeekJsonMock,
      // category-fix now calls the usage-aware variant (it needs the response's
      // token counts for the digest). Adapt the parsed-only mock so the
      // per-case fetchDeepSeekJsonMock setups still apply.
      fetchDeepSeekJsonWithUsage: async (...args: unknown[]) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
      UNTRUSTED_NOTE: "",
    }));
    vi.doMock("../../src/lib/store/supabase.js", () => ({ supabase: { from: supabaseFromMock } }));
    vi.doMock("../../src/lib/category/category-keyword-cache.js", () => ({
      clearCategoryKeywordCache: vi.fn(),
    }));

    const { processBatch } = await import("../../src/lib/category/category-batch.js");
    const { getAutoFixSnapshot } = await import("../../src/lib/autofix/autofix-buffer.js");

    const result = await processBatch([
      {
        id: "evt-1",
        title: "Live Music Concert",
        description: "Singer-songwriter performance",
        source: "eventbrite",
        category: ["others"],
      },
    ]);

    expect(result.fixed).toBe(1);
    expect(result.keywordsLearned).toBeGreaterThan(0);

    const s = getAutoFixSnapshot();
    expect(s.category.fixed).toHaveLength(1);
    expect(s.category.fixed[0]).toMatchObject({
      title: "Live Music Concert",
      source: "eventbrite",
      oldCategory: ["others"],
      newCategory: ["arts"],
      ruleSaved: true,
    });
    expect(s.category.rulesSaved).toBe(1);
  });

  it("does NOT record when DeepSeek's category equals the original (no change)", async () => {
    const fetchDeepSeekJsonMock = vi.fn().mockResolvedValue({
      results: [{ id: "evt-1", category: ["arts"] }],
    });

    vi.doMock("../../src/lib/deepseek/deepseek.js", () => ({
      fetchDeepSeekJson: fetchDeepSeekJsonMock,
      // category-fix now calls the usage-aware variant (it needs the response's
      // token counts for the digest). Adapt the parsed-only mock so the
      // per-case fetchDeepSeekJsonMock setups still apply.
      fetchDeepSeekJsonWithUsage: async (...args: unknown[]) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
      UNTRUSTED_NOTE: "",
    }));
    vi.doMock("../../src/lib/store/supabase.js", () => ({
      supabase: {
        from: vi.fn(() => ({
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ error: null }),
          upsert: vi.fn().mockResolvedValue({ error: null }),
        })),
      },
    }));
    vi.doMock("../../src/lib/category/category-keyword-cache.js", () => ({
      clearCategoryKeywordCache: vi.fn(),
    }));

    const { processBatch } = await import("../../src/lib/category/category-batch.js");
    const { getAutoFixSnapshot } = await import("../../src/lib/autofix/autofix-buffer.js");

    await processBatch([
      {
        id: "evt-1",
        title: "Curator Tour",
        description: null,
        source: "sistic",
        category: ["arts"],
      },
    ]);

    expect(getAutoFixSnapshot().category.fixed).toEqual([]);
  });

  it("records ruleSaved=false when keyword upsert errors", async () => {
    const fetchDeepSeekJsonMock = vi.fn().mockResolvedValue({
      results: [{ id: "evt-1", category: ["sports"] }],
    });
    const supabaseFromMock = vi.fn((table: string) => {
      if (table === "events") {
        return {
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      if (table === "category_keywords") {
        return {
          upsert: () => ({
            select: async () => ({ data: null, error: { message: "unique constraint" } }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    });

    vi.doMock("../../src/lib/deepseek/deepseek.js", () => ({
      fetchDeepSeekJson: fetchDeepSeekJsonMock,
      // category-fix now calls the usage-aware variant (it needs the response's
      // token counts for the digest). Adapt the parsed-only mock so the
      // per-case fetchDeepSeekJsonMock setups still apply.
      fetchDeepSeekJsonWithUsage: async (...args: unknown[]) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t: string) => t.replace(/<\/?untrusted_data>/gi, ""),
      UNTRUSTED_NOTE: "",
    }));
    vi.doMock("../../src/lib/store/supabase.js", () => ({ supabase: { from: supabaseFromMock } }));
    vi.doMock("../../src/lib/category/category-keyword-cache.js", () => ({
      clearCategoryKeywordCache: vi.fn(),
    }));

    const { processBatch } = await import("../../src/lib/category/category-batch.js");
    const { getAutoFixSnapshot } = await import("../../src/lib/autofix/autofix-buffer.js");

    await processBatch([
      {
        id: "evt-1",
        title: "Volleyball Clinic",
        description: null,
        source: "meetup",
        category: ["others"],
      },
    ]);

    const s = getAutoFixSnapshot();
    expect(s.category.fixed).toHaveLength(1);
    expect(s.category.fixed[0].ruleSaved).toBe(false);
    expect(s.category.fixed[0].ruleSaveError).toBeDefined();
    expect(s.category.rulesSaved).toBe(0);
  });
});
