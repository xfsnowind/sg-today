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
  processBatchMock: vi.fn(async (_events: unknown[]) => ({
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
      fetchDeepSeekJsonWithUsage: async (...args) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t) => t.replace(/<\/?untrusted_data>/gi, ""),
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
      fetchDeepSeekJsonWithUsage: async (...args) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t) => t.replace(/<\/?untrusted_data>/gi, ""),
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
      fetchDeepSeekJsonWithUsage: async (...args) => ({
        parsed: await fetchDeepSeekJsonMock(...args),
      }),
      sanitizeUntrusted: (t) => t.replace(/<\/?untrusted_data>/gi, ""),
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
