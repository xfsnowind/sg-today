import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({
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

vi.mock("../../src/lib/category-fix.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../src/lib/category-fix.js")>();
  return { ...orig, processBatch: processBatchMock };
});

import {
  enqueueSuspicious,
  flushAll,
  _resetBuffer,
  type BufferedSuspiciousEvent,
} from "../../src/lib/category-fix-buffer.js";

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

  it("auto-flushes when buffer hits batch size = 20", async () => {
    for (let i = 0; i < 20; i++) {
      enqueueSuspicious(makeEvent(`e${i}`));
    }
    // The 20th enqueue triggers a fire-and-forget flush; await it via flushAll
    await flushAll();

    expect(processBatchMock).toHaveBeenCalledTimes(1);
    expect(processBatchMock.mock.calls[0][0]).toHaveLength(20);
  });

  it("flushAll empties remaining < 20 events", async () => {
    for (let i = 0; i < 7; i++) {
      enqueueSuspicious(makeEvent(`e${i}`));
    }

    await flushAll();

    expect(processBatchMock).toHaveBeenCalledTimes(1);
    expect(processBatchMock.mock.calls[0][0]).toHaveLength(7);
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
