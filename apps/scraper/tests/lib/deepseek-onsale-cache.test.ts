/**
 * On-sale extraction cache (#61 Task 4).
 *
 * The whole cost-control story of this issue lives here: unchanged copy must
 * cost zero, and a promoter adding a presale tier must re-trigger extraction.
 *
 * 🚨 TWO HARD RULES, and they pull in opposite directions, so the tests below
 * pin both:
 *
 *   1. An EMPTY signature is NEVER cached. It cannot be distinguished from a
 *      text-extraction failure, and caching it freezes that failure forever:
 *      empty signature -> constant hash -> permanent cache hit -> that event's
 *      release info is never read again, presenting as a healthy cache-hit
 *      rate with a beautiful bill. Strictly worse than double-billing.
 *
 *   2. A CONFIRMED "this page genuinely carries no release info" IS cached.
 *      Caching only positive answers is the exact bug that re-billed 89% of
 *      suspicious events every run (docs/data-pipeline.md §3).
 *
 * They are distinguishable, and that distinction is the design: a NON-EMPTY
 * signature whose extraction found no upcoming release is a real answer worth
 * remembering; an EMPTY signature is a suspected parse failure worth retrying.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import {
  ONSALE_CACHE_TTL_DAYS,
  getCachedOnSale,
  putCachedOnSale,
} from "../../src/lib/deepseek/deepseek-onsale-cache.js";
import { hashRawText } from "../../src/lib/deepseek/deepseek-cache.js";

beforeEach(() => mockFrom.mockReset());

/** Mock a select that resolves to `row`, plus a chainable update for telemetry. */
function mockSelect(row: Record<string, unknown> | null) {
  const update = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      // supabase-js's builder is a lazy thenable: `.then()` is what issues
      // the request. Returning a real promise reproduces that faithfully
      // instead of hand-rolling `then` on a plain object.
      eq: vi.fn().mockResolvedValue({ error: null }),
    }),
  });
  const select = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      }),
    }),
  });
  mockFrom.mockReturnValue({ select, update });
  return { select, update };
}

/** Mock an upsert and hand back the spy so the payload can be asserted. */
function mockUpsert() {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  mockFrom.mockReturnValue({ upsert });
  return upsert;
}

const SIG = "Start: 5 Jun 2026 : 12PM | General Sale Start: 6 Jun 2026 : 10AM";

describe("ONSALE_CACHE_TTL_DAYS", () => {
  it("is 365, because a release time that has passed is immutable history", () => {
    // Deliberately NOT deepseek_date_cache's 60: copying that would
    // re-purchase settled facts every two months. A date can move
    // (postponement); a release instant that already happened cannot.
    expect(ONSALE_CACHE_TTL_DAYS).toBe(365);
  });
});

describe("getCachedOnSale", () => {
  it("returns null on a miss", async () => {
    mockSelect(null);
    expect(await getCachedOnSale("sportshub", SIG)).toBeNull();
  });

  it("returns the cached answer on a hit within TTL", async () => {
    mockSelect({
      on_sale_at: "2026-06-05T04:00:00.000Z",
      on_sale_tiers: [{ label: "General Sale", startsAt: "2026-06-05T04:00:00.000Z" }],
      confidence: 90,
      created_at: new Date(Date.now() - 1_000_000).toISOString(),
      hit_count: 3,
    });

    expect(await getCachedOnSale("sportshub", SIG)).toEqual({
      onSaleAt: "2026-06-05T04:00:00.000Z",
      tiers: [{ label: "General Sale", startsAt: "2026-06-05T04:00:00.000Z" }],
      confidence: 90,
    });
  });

  it("returns a confirmed no-release answer as an answer, not a miss", async () => {
    // 🚨 Hard rule 2. If this read as a miss, every page without an upcoming
    // release would be re-extracted on every run — the 89% re-billing bug.
    mockSelect({
      on_sale_at: null,
      on_sale_tiers: [],
      confidence: 85,
      created_at: new Date().toISOString(),
      hit_count: 1,
    });

    const hit = await getCachedOnSale("sportshub", SIG);
    expect(hit).not.toBeNull();
    expect(hit!.onSaleAt).toBeNull();
  });

  it("treats a row older than the TTL as a miss", async () => {
    mockSelect({
      on_sale_at: null,
      on_sale_tiers: [],
      confidence: 90,
      created_at: new Date(Date.now() - (ONSALE_CACHE_TTL_DAYS + 1) * 86_400_000).toISOString(),
      hit_count: 1,
    });

    expect(await getCachedOnSale("sportshub", SIG)).toBeNull();
  });

  it("never queries at all for an empty signature", async () => {
    // 🚨 Hard rule 1, read side. sha256("") is a constant, so a lookup on it
    // would collide every failed page onto one row.
    expect(await getCachedOnSale("sportshub", "")).toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("selects hit_count so the counter actually increments", async () => {
    // The sibling `deepseek_date_cache` omits `hit_count` from its select, so
    // its `(hit_count ?? 0) + 1` is permanently 1 and the hot/cold-row signal
    // the migration promised has never worked. Not copying that bug.
    const { select } = mockSelect({
      on_sale_at: null,
      on_sale_tiers: [],
      confidence: 90,
      created_at: new Date().toISOString(),
      hit_count: 7,
    });
    await getCachedOnSale("sportshub", SIG);
    expect(select.mock.calls[0][0]).toContain("hit_count");
  });

  it("throws when supabase errors, so a broken cache cannot look like a miss", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } }),
          }),
        }),
      }),
    });
    await expect(getCachedOnSale("sportshub", SIG)).rejects.toThrow(/boom/);
  });
});

describe("putCachedOnSale", () => {
  it("refuses to cache an empty signature", async () => {
    // 🚨 Hard rule 1, write side — the one that would freeze a failure forever.
    const upsert = mockUpsert();
    const res = await putCachedOnSale("sportshub", "", {
      onSaleAt: null,
      tiers: [],
      confidence: 0,
    });
    expect(res.cached).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses to cache a whitespace-only signature", async () => {
    const upsert = mockUpsert();
    expect(
      (await putCachedOnSale("sportshub", "   ", { onSaleAt: null, tiers: [], confidence: 0 }))
        .cached,
    ).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("caches a confirmed no-release verdict", async () => {
    // 🚨 Hard rule 2 — distinguishable from rule 1 by the signature being
    // non-empty: we DID read release wording, extraction just found nothing
    // upcoming in it.
    const upsert = mockUpsert();
    const res = await putCachedOnSale("sportshub", SIG, {
      onSaleAt: null,
      tiers: [],
      confidence: 85,
    });
    expect(res.cached).toBe(true);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("writes created_at explicitly on every upsert", async () => {
    // Copied invariant (docs/data-pipeline.md §3): the column default only
    // fires on INSERT, so a conflicting upsert keeps the ORIGINAL value and an
    // expired row could never be revived — reads expire on created_at.
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 85 });

    const payload = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(typeof payload.created_at).toBe("string");
    expect(typeof payload.last_hit_at).toBe("string");
    expect(upsert.mock.calls[0][1]).toEqual({ onConflict: "source,raw_text_hash" });
  });

  it("never writes null into either NOT NULL column", async () => {
    // `confidence` and `raw_text_sample` are both `not null`. A single
    // violation rejects the whole batch (CLAUDE.md), and the no-release branch
    // is exactly where a careless implementation would pass nulls.
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 0 });

    const payload = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.confidence).not.toBeNull();
    expect(payload.raw_text_sample).toBeTruthy();
  });

  it("writes a whole confidence, as the integer column refuses a fraction", async () => {
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 92.5 });

    expect(upsert.mock.calls[0][0].confidence).toBe(92);
  });

  it("keys on the signature, not the raw body", async () => {
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 90 });

    const payload = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.raw_text_hash).toBe(hashRawText("sportshub", SIG));
  });

  it("re-extracts once the promoter adds a tier, because the key changes", async () => {
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 90 });
    const before = (upsert.mock.calls[0][0] as Record<string, unknown>).raw_text_hash;

    const upsert2 = mockUpsert();
    await putCachedOnSale("sportshub", `${SIG} | Extra Presale Start: 1 Dec 2026 : 10AM`, {
      onSaleAt: null,
      tiers: [],
      confidence: 90,
    });
    expect((upsert2.mock.calls[0][0] as Record<string, unknown>).raw_text_hash).not.toBe(before);
  });

  it("truncates the audit sample rather than storing the whole signature", async () => {
    const upsert = mockUpsert();
    await putCachedOnSale("sportshub", "Start: ".repeat(400), {
      onSaleAt: null,
      tiers: [],
      confidence: 90,
    });
    const sample = (upsert.mock.calls[0][0] as Record<string, unknown>).raw_text_sample as string;
    expect(sample.length).toBeLessThanOrEqual(500);
  });

  it("throws when the upsert fails, so a silent cache miss cannot hide it", async () => {
    const upsert = vi.fn().mockResolvedValue({ error: { message: "constraint" } });
    mockFrom.mockReturnValue({ upsert });
    await expect(
      putCachedOnSale("sportshub", SIG, { onSaleAt: null, tiers: [], confidence: 90 }),
    ).rejects.toThrow(/constraint/);
  });
});
