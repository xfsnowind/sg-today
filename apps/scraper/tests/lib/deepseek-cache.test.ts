import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  hashRawText,
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
  CACHE_TTL_DAYS,
} from "../../src/lib/deepseek-cache.js";

beforeEach(() => {
  mockFrom.mockReset();
});

describe("hashRawText", () => {
  it("produces a stable 64-char hex digest", () => {
    const h = hashRawText("sistic", "Sun, 5 Apr 2026, 2pm");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashRawText("sistic", "Sun, 5 Apr 2026, 2pm"));
  });

  it("differs across sources for identical raw_text", () => {
    expect(hashRawText("sistic", "x")).not.toBe(hashRawText("onepa", "x"));
  });

  it("differs across raw_text for identical source", () => {
    expect(hashRawText("sistic", "a")).not.toBe(hashRawText("sistic", "b"));
  });

  it("uses NUL separator so source-name boundary can't collide", () => {
    // "ab" + "" vs "a" + "b" must hash differently because of the NUL separator
    expect(hashRawText("ab", "")).not.toBe(hashRawText("a", "b"));
  });
});

describe("getCachedDeepSeekDate", () => {
  function mockSelect(row: Record<string, unknown> | null) {
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
          }),
        }),
      }),
      update,
    });
    return { update };
  }

  it("returns null on cache miss", async () => {
    mockSelect(null);
    const result = await getCachedDeepSeekDate("sistic", "anything");
    expect(result).toBeNull();
  });

  it("returns parsed answer on cache hit within TTL", async () => {
    const recent = new Date(Date.now() - 1_000_000).toISOString();
    mockSelect({
      start_time: "2026-04-07T10:30:00+08:00",
      end_time: "2026-04-07T12:00:00+08:00",
      confidence: 95,
      is_recurring: false,
      occurrence_dates: null,
      created_at: recent,
      hit_count: 3,
    });

    const result = await getCachedDeepSeekDate("sistic", "Sat, 07 Apr 2026 10.30AM");
    expect(result).toEqual({
      startTime: "2026-04-07T10:30:00+08:00",
      endTime: "2026-04-07T12:00:00+08:00",
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });
  });

  it("returns null when row is older than CACHE_TTL_DAYS", async () => {
    const stale = new Date(Date.now() - (CACHE_TTL_DAYS + 1) * 86_400_000).toISOString();
    mockSelect({
      start_time: "2026-01-01T00:00:00+08:00",
      end_time: null,
      confidence: 90,
      is_recurring: false,
      occurrence_dates: null,
      created_at: stale,
      hit_count: 1,
    });

    const result = await getCachedDeepSeekDate("sistic", "old text");
    expect(result).toBeNull();
  });

  it("throws when supabase returns an error", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi
              .fn()
              .mockResolvedValue({ data: null, error: { message: "rls denied" } }),
          }),
        }),
      }),
    });

    await expect(getCachedDeepSeekDate("sistic", "x")).rejects.toThrow(/rls denied/);
  });

  it("fires the telemetry UPDATE chain on cache hit (regression: void on a thenable never invokes .then)", async () => {
    // PostgrestBuilder is a lazy thenable — only `.then()` triggers fetch.
    // If a future refactor reverts to `void <builder>`, .then is never called
    // and hit_count / last_hit_at silently never update. Spy on the terminal
    // eq() to confirm the chain settled (i.e., .then resolved its callback).
    const recent = new Date(Date.now() - 1_000_000).toISOString();
    const terminalEq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: terminalEq }),
    });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                start_time: "2026-04-07T10:30:00+08:00",
                end_time: null,
                confidence: 95,
                is_recurring: false,
                occurrence_dates: null,
                created_at: recent,
                hit_count: 3,
              },
              error: null,
            }),
          }),
        }),
      }),
      update,
    });

    await getCachedDeepSeekDate("sistic", "telemetry probe");
    // Yield a microtask so the fire-and-forget .then(noop, noop) settles.
    await Promise.resolve();

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ hit_count: 4 }));
    expect(terminalEq).toHaveBeenCalledOnce();
  });
});

describe("putCachedDeepSeekDate", () => {
  it("upserts with the (source, raw_text_hash) conflict key", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await putCachedDeepSeekDate("sistic", "raw text here", {
      startTime: "2026-04-07T10:30:00+08:00",
      endTime: null,
      confidence: 95,
    });

    expect(mockFrom).toHaveBeenCalledWith("deepseek_date_cache");
    expect(upsert).toHaveBeenCalledOnce();
    const [row, opts] = upsert.mock.calls[0]!;
    expect(opts).toEqual({ onConflict: "source,raw_text_hash" });
    expect(row).toMatchObject({
      source: "sistic",
      raw_text_hash: hashRawText("sistic", "raw text here"),
      raw_text_sample: "raw text here",
      start_time: "2026-04-07T10:30:00+08:00",
      end_time: null,
      confidence: 95,
      is_recurring: false,
      occurrence_dates: null,
    });
  });

  it("truncates raw_text_sample to 500 chars", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    const longText = "x".repeat(2000);
    await putCachedDeepSeekDate("eventbrite", longText, {
      startTime: "2026-04-07T10:30:00+08:00",
      endTime: null,
      confidence: 90,
    });

    const row = upsert.mock.calls[0]![0] as { raw_text_sample: string };
    expect(row.raw_text_sample.length).toBe(500);
  });

  it("throws when supabase returns an error", async () => {
    mockFrom.mockReturnValue({
      upsert: vi.fn().mockResolvedValue({ error: { message: "permission denied" } }),
    });

    await expect(
      putCachedDeepSeekDate("sistic", "x", {
        startTime: "2026-04-07T10:30:00+08:00",
        endTime: null,
        confidence: 95,
      }),
    ).rejects.toThrow(/permission denied/);
  });
});
