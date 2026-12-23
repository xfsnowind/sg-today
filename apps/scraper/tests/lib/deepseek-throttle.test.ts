import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      upsert: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: "1" }, error: null }),
    }),
  },
}));

import {
  callDeepSeek,
  callDeepSeekPrice,
  _resetDeepSeekThrottle,
} from "../../src/lib/deepseek/deepseek.js";

// Concurrent DeepSeek calls (sistic enrichWithDetailTimes fires Promise.all
// batches of 5; eventbrite / onepa / auto-fix / price-fix / inline-autofix
// run sequential for-loops with no inter-call delay). To avoid 429 rate-limit
// rejections we serialize ALL DeepSeek requests through a single in-process
// queue with a configurable minimum interval. Tests assert that:
//   - 3 concurrent callers complete in roughly N * interval (not interleaved)
//   - the gate is shared across callDeepSeek and callDeepSeekPrice
//   - the gate respects DEEPSEEK_MIN_INTERVAL_MS=0 escape hatch

function makeOkFetch() {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              extracted: {
                start_date: "2026-04-10",
                start_time: "20:00",
                end_date: null,
                end_time: null,
              },
              is_reusable: false,
              confidence: 50,
              rule: null,
            }),
          },
        },
      ],
    }),
  });
}

describe("DeepSeek request throttle", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DEEPSEEK_API_KEY = "test-key";
    _resetDeepSeekThrottle();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
    _resetDeepSeekThrottle();
  });

  it("serializes 3 concurrent calls with the minimum interval between them", async () => {
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "80";
    vi.stubGlobal("fetch", makeOkFetch());

    const t0 = Date.now();
    await Promise.all([
      callDeepSeek("sistic", "10 Apr 2026, 8pm"),
      callDeepSeek("sistic", "11 Apr 2026, 8pm"),
      callDeepSeek("sistic", "12 Apr 2026, 8pm"),
    ]);
    const elapsed = Date.now() - t0;

    // 3 calls × 80 ms gate ≥ 160 ms (the first call has no wait; calls 2 and 3
    // each wait one interval after the prior call's start). Allow generous
    // upper bound to absorb CI scheduling jitter.
    expect(elapsed).toBeGreaterThanOrEqual(150);
    expect(elapsed).toBeLessThan(800);
  });

  it("shares the same throttle slot across callDeepSeek and callDeepSeekPrice", async () => {
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "60";
    const mockFetch = makeOkFetch();
    vi.stubGlobal("fetch", mockFetch);

    const t0 = Date.now();
    await Promise.all([
      callDeepSeek("sistic", "10 Apr 2026, 8pm"),
      callDeepSeekPrice("sistic", "Tickets from $48"),
      callDeepSeek("sistic", "11 Apr 2026, 8pm"),
      callDeepSeekPrice("sistic", "Tickets from $58"),
    ]);
    const elapsed = Date.now() - t0;

    // 4 calls across both endpoints share the same gate → ≥ 3 × 60 ms = 180 ms
    expect(elapsed).toBeGreaterThanOrEqual(170);
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it("does not throttle when DEEPSEEK_MIN_INTERVAL_MS=0", async () => {
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    vi.stubGlobal("fetch", makeOkFetch());

    const t0 = Date.now();
    await Promise.all([
      callDeepSeek("sistic", "10 Apr 2026, 8pm"),
      callDeepSeek("sistic", "11 Apr 2026, 8pm"),
      callDeepSeek("sistic", "12 Apr 2026, 8pm"),
    ]);
    const elapsed = Date.now() - t0;

    expect(elapsed).toBeLessThan(80);
  });
});
