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

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      update: vi.fn().mockImplementation(() => ({
        eq: vi.fn().mockResolvedValue({ error: null }),
      })),
      upsert: vi.fn().mockResolvedValue({ error: null }),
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

/** Output tokens/event measured on 2026-09-06 with thinking disabled. */
const MEASURED = { plain: 19, anchor: 31 };

function makeBatch(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    title: `Event ${i}`,
    description: null,
    source: "onepa",
    source_id: `sid-${i}`,
    category: ["others"],
  }));
}

beforeEach(() => {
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
    for (const n of [1, 4, 8, 13, 19, 20]) {
      for (const learnAnchor of [false, true]) {
        mockFetchWithUsage.mockClear();
        await processBatch(makeBatch(n), { learnAnchor });
        const cap = mockFetchWithUsage.mock.calls[0][0].max_tokens as number;
        expect(cap).toBeGreaterThan(n * (learnAnchor ? MEASURED.anchor : MEASURED.plain));
      }
    }
  });
});
