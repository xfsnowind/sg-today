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
import { describe, expect, it, vi } from "vitest";

// These modules construct a Supabase client at import time; only their constants
// are under test here.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import { CACHE_TTL_DAYS } from "../../src/lib/deepseek/deepseek-cache.js";

describe("deepseek_date_cache TTL", () => {
  it("is 60 days", () => {
    expect(CACHE_TTL_DAYS).toBe(60);
  });

  it("is shorter than the category cache, because dates change and genres do not", async () => {
    const { CATEGORY_CACHE_TTL_DAYS } =
      await import("../../src/lib/deepseek/deepseek-category-cache.js");
    expect(CACHE_TTL_DAYS).toBeLessThan(CATEGORY_CACHE_TTL_DAYS);
  });
});
