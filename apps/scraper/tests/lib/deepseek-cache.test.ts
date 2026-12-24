import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  hashRawText,
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
  CACHE_TTL_DAYS,
} from "../../src/lib/deepseek/deepseek-cache.js";
import { CATEGORY_CACHE_TTL_DAYS } from "../../src/lib/deepseek/deepseek-category-cache.js";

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

/** The one row that a read finds. */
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

describe("getCachedDeepSeekDate", () => {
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

/**
 * `hit_count` never left 1.
 *
 * The migration that created the table says "last_hit_at + hit_count let admins
 * identify hot-vs-cold cache rows", and the read path does UPDATE it — with
 * `(data.hit_count ?? 0) + 1`. But `hit_count` was not in the SELECT column
 * list, so `data.hit_count` was always undefined and every bump wrote 1.
 *
 * Measured on the live table 2026-09-05: 125 rows, **125** of them at
 * hit_count = 1, while 118 had a `last_hit_at` on a strictly later day than
 * their `created_at` — i.e. they demonstrably were re-served, some of them for
 * months. The digest reported 170 avoided calls that day and the only column
 * that could show which rows earn their keep read 1 everywhere.
 */
describe("getCachedDeepSeekDate hit_count telemetry", () => {
  function mockSelectCapturingUpdate(row: Record<string, unknown>) {
    const updatePayloads: Record<string, unknown>[] = [];
    const selectedColumns: string[] = [];
    mockFrom.mockReturnValue({
      select: vi.fn().mockImplementation((cols: string) => {
        selectedColumns.push(cols);
        return {
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
            }),
          }),
        };
      }),
      update: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        updatePayloads.push(payload);
        return {
          eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
        };
      }),
    });
    return { updatePayloads, selectedColumns };
  }

  it("increments from the row's real hit_count", async () => {
    const { updatePayloads, selectedColumns } = mockSelectCapturingUpdate({
      start_time: "2026-04-07T10:30:00+08:00",
      end_time: null,
      confidence: 95,
      is_recurring: false,
      occurrence_dates: null,
      created_at: new Date(Date.now() - 1_000_000).toISOString(),
      hit_count: 7,
    });

    await getCachedDeepSeekDate("sportshub", "21 - 27 Sep 2026");
    // The telemetry UPDATE is fire-and-forget, so let the microtask run.
    await new Promise((r) => setTimeout(r, 0));

    expect(selectedColumns[0]).toContain("hit_count");
    expect(updatePayloads[0]?.hit_count).toBe(8);
  });
});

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
describe("putCachedDeepSeekDate restarts the TTL clock", () => {
  const ANSWER = {
    startTime: "2026-09-27T11:00:00+08:00",
    endTime: null,
    confidence: 95,
  };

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
    mockSelect({
      start_time: ANSWER.startTime,
      end_time: null,
      confidence: 95,
      is_recurring: false,
      occurrence_dates: null,
      created_at: staleCreatedAt,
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
    mockSelect({
      start_time: persisted.start_time,
      end_time: persisted.end_time,
      confidence: persisted.confidence,
      is_recurring: persisted.is_recurring,
      occurrence_dates: persisted.occurrence_dates,
      created_at: storedCreatedAt,
    });
    const hit = await getCachedDeepSeekDate("sistic", "sto2026 prose");
    expect(hit).not.toBeNull();
    expect(hit?.startTime).toBe(ANSWER.startTime);
  });
});

/**
 * The date cache TTL is 60 days, and that number is a deliberate choice.
 *
 * Every other TTL test in this suite asserts behaviour RELATIVE to
 * `CACHE_TTL_DAYS` (`Date.now() - (CACHE_TTL_DAYS + 1) * 86_400_000`), so they
 * stay green whatever the constant holds. Nothing pinned the value, which is the
 * one thing that decides how often the scraper re-pays for an answer it already
 * has.
 *
 * Raised from 30 on 2026-08-14. The date cache is currently the ONLY mechanism in
 * this pipeline that reliably avoids repeat DeepSeek spend: the 08-14 fast run
 * served 19 date answers from cache (sistic 11, eventbrite 8) and made 1 real
 * call, against 9 calls / 27,302 tokens the run before. The rule layer was
 * supposed to be the durable fix, but sistic learned 0 rules from 15,402 tokens
 * of phase-2 spend because its rules are unreachable by construction (trained on
 * `event_date_notes` prose, executed against `raw_date_text`), so the cache is
 * carrying the savings alone.
 *
 * 60 days rather than "no expiry": an event's date CAN change (postponement,
 * venue reschedule), and `raw_text` is hashed into the key so a changed source
 * string re-asks immediately — but an UNCHANGED string whose real-world answer
 * moved would otherwise be served stale forever. A finite TTL bounds that.
 * Contrast `deepseek_category_cache` at 365 days, which is longer on purpose: an
 * event's GENRE doesn't change, while its date does.
 */
describe("deepseek_date_cache TTL", () => {
  it("is 60 days", () => {
    expect(CACHE_TTL_DAYS).toBe(60);
  });

  it("is shorter than the category cache, because dates change and genres do not", () => {
    expect(CACHE_TTL_DAYS).toBeLessThan(CATEGORY_CACHE_TTL_DAYS);
  });
});
