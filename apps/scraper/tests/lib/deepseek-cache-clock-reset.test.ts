/**
 * `putCachedDeepSeekDate` must write `created_at` explicitly so a re-answer
 * restarts the TTL clock.
 *
 * The bug (measured 2026-08-10): the upsert set `last_hit_at` but omitted
 * `created_at`, whose default only applies on INSERT — so a conflicting upsert
 * kept the first-ever value forever. Reads expire on `created_at`, so an expired
 * row could never be revived however often DeepSeek re-answered it: 88/101 rows
 * (87.1%) past TTL, and two fast runs 10 minutes apart both re-paid for the same
 * 9 sistic events. Same defect previously fixed in `putCachedDeepSeekCategory`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import {
  putCachedDeepSeekDate,
  getCachedDeepSeekDate,
  CACHE_TTL_DAYS,
} from "../../src/lib/deepseek/deepseek-cache.js";

beforeEach(() => {
  mockFrom.mockReset();
});

const ANSWER = {
  startTime: "2026-09-27T11:00:00+08:00",
  endTime: null,
  confidence: 95,
};

describe("putCachedDeepSeekDate restarts the TTL clock", () => {
  it("writes created_at explicitly", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    const before = Date.now();
    await putCachedDeepSeekDate("sistic", "Event date range: ...", ANSWER);
    const after = Date.now();

    const row = upsert.mock.calls[0]![0] as Record<string, unknown>;
    // The whole fix: without this key the DB default only applies on INSERT, so
    // a conflicting upsert leaves the original (possibly expired) timestamp.
    expect(row).toHaveProperty("created_at");
    const written = new Date(row.created_at as string).getTime();
    expect(written).toBeGreaterThanOrEqual(before);
    expect(written).toBeLessThanOrEqual(after);
  });

  it("keeps created_at and last_hit_at consistent on a fresh answer", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });

    await putCachedDeepSeekDate("sistic", "x", ANSWER);

    const row = upsert.mock.calls[0]![0] as Record<string, string>;
    // Both describe "answered just now". A drift here would mean the read path
    // (created_at) and the eviction telemetry (last_hit_at) disagree about age.
    const delta = Math.abs(
      new Date(row.created_at).getTime() - new Date(row.last_hit_at).getTime(),
    );
    expect(delta).toBeLessThan(1000);
  });

  it("makes a re-answered row readable again (the production symptom)", async () => {
    // Simulates the exact production sequence: a row whose created_at is far
    // past the TTL gets re-answered, and the next read must HIT rather than
    // expire. Before the fix the re-answer preserved the stale created_at and
    // this read returned null forever.
    const staleCreatedAt = new Date(Date.now() - (CACHE_TTL_DAYS + 67) * 86_400_000).toISOString();

    // 1. Read with the stale row -> miss (correctly expired).
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });
    mockFrom.mockReturnValue({
      update,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                start_time: ANSWER.startTime,
                end_time: null,
                confidence: 95,
                is_recurring: false,
                occurrence_dates: null,
                created_at: staleCreatedAt,
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    expect(await getCachedDeepSeekDate("sistic", "sto2026 prose")).toBeNull();

    // 2. DeepSeek re-answers; capture what the upsert would persist.
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ upsert });
    await putCachedDeepSeekDate("sistic", "sto2026 prose", ANSWER);
    const persisted = upsert.mock.calls[0]![0] as Record<string, unknown>;

    // Model the DB honestly: `created_at` has a DEFAULT, so when the upsert
    // payload omits it the conflicting row KEEPS its stale value. Without this,
    // the read below would see `undefined` -> NaN age -> a false pass.
    const storedCreatedAt = persisted.created_at ?? staleCreatedAt;

    // 3. Read again with the row as re-written -> must HIT now.
    mockFrom.mockReturnValue({
      update,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                start_time: persisted.start_time,
                end_time: persisted.end_time,
                confidence: persisted.confidence,
                is_recurring: persisted.is_recurring,
                occurrence_dates: persisted.occurrence_dates,
                created_at: storedCreatedAt,
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    const hit = await getCachedDeepSeekDate("sistic", "sto2026 prose");
    expect(hit).not.toBeNull();
    expect(hit?.startTime).toBe(ANSWER.startTime);
  });

  it("still expires a row that genuinely has not been re-answered", async () => {
    // The TTL must keep working — the fix restarts the clock on a WRITE, it does
    // not make rows immortal. An unnoticed bad answer still ages out.
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    });
    mockFrom.mockReturnValue({
      update,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                start_time: ANSWER.startTime,
                end_time: null,
                confidence: 95,
                is_recurring: false,
                occurrence_dates: null,
                created_at: new Date(Date.now() - (CACHE_TTL_DAYS + 1) * 86_400_000).toISOString(),
              },
              error: null,
            }),
          }),
        }),
      }),
    });
    expect(await getCachedDeepSeekDate("sistic", "old")).toBeNull();
  });
});
