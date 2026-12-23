/**
 * `price_asked_at` — the state that says "we already asked DeepSeek about this
 * event's price prose", so it is never re-asked.
 *
 * Why (measured 2026-08-11): `applyPriceAutoFix` recorded NOTHING unless the
 * answer produced a usable price (`recordPriceFix` runs inside
 * `if (result.resolved && result.price)`), and it deliberately stopped writing
 * `raw_price_text` once the post-scrape cron was deleted. So a low-confidence OR
 * confident-but-one-sided answer left the event byte-identical and the next
 * scrape re-derived the same prose and re-paid. The visitsg "Affordable Art Fair
 * Singapore 2026" card was answered at confidence 90 on two consecutive slow runs
 * (2,903 then 2,851 tokens) with nothing persisted either time.
 *
 * The event is mutated in place (same as the price fields) so the pending
 * `upsertEvents` carries the stamp — no extra DB round-trip.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const { mockProcess, mockRecordPriceFix } = vi.hoisted(() => ({
  mockProcess: vi.fn(),
  mockRecordPriceFix: vi.fn(),
}));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/price/price-auto-fix.js", () => ({
  processPriceAutoFix: mockProcess,
  PRICE_ASK_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/autofix/auto-fix.js", () => ({ processAutoFix: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({ callDeepSeek: vi.fn() }));
vi.mock("../../src/lib/autofix/autofix-buffer.js", () => ({
  recordPriceFix: mockRecordPriceFix,
  recordDateFix: vi.fn(),
  recordDateNeedsReview: vi.fn(),
}));

import { applyPriceAutoFix } from "../../src/lib/autofix/inline-autofix.js";

// Mirrors the mocked value above; the real constant lives in price-auto-fix.ts.
const PRICE_ASK_TTL_DAYS = 30;

function event(over: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Affordable Art Fair Singapore 2026",
    start_time: "2026-08-11T01:00:00Z",
    category: [],
    is_free: false,
    source: "visitsg",
    source_id: "aaf-2026",
    ...over,
  } as ScraperEvent;
}

/**
 * `dedupedDeepSeekCall` memoizes per (source, snippet) for the whole process and
 * exposes no reset hook, so every case needs its OWN snippet — a shared one
 * returns the first case's cached promise and the spy never fires.
 */
let snippetSeq = 0;
function uniqueSnippet(): string {
  snippetSeq += 1;
  return `all priced below S$15,00${snippetSeq}`;
}

/** The exact production answer: confident, reusable, but ONE-SIDED. */
function oneSidedAnswer() {
  return {
    resolved: false,
    price: null,
    ruleSaved: true,
    ruleSavedActive: true,
    ruleSaveError: null,
    deepseekResponse: {
      extracted: { min: null, max: 15000, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 90,
      rule: null,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("applyPriceAutoFix records that it asked", () => {
  it("stamps price_asked_at for a CONFIDENT BUT UNUSABLE answer — the production loop", async () => {
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const ev = event();

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(ev.price_asked_at).toBeTruthy();
    expect(new Date(ev.price_asked_at!).getTime()).toBeLessThanOrEqual(Date.now());
    // Price still not applied — recording the ask must not change the verdict.
    expect(ev.price_min ?? null).toBeNull();
  });

  it("stamps price_asked_at for a LOW-confidence answer too", async () => {
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue({
      ...oneSidedAnswer(),
      deepseekResponse: {
        extracted: { min: null, max: null, currency: null, isFree: false },
        is_reusable: false,
        confidence: 20,
        rule: null,
      },
    });
    const ev = event();

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);
    expect(ev.price_asked_at).toBeTruthy();
  });

  it("stamps price_asked_at on a successful fix as well", async () => {
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue({
      resolved: true,
      price: { min: 20, max: 50, currency: "SGD", isFree: false },
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 95, rule: null },
    });
    const ev = event();

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(ev.price_asked_at).toBeTruthy();
    expect(ev.price_min).toBe(20);
  });

  it("keeps the snippet in raw_price_text so the answer can be re-derived later", async () => {
    const SNIPPET = uniqueSnippet();
    // The column exists for exactly this ("scraper saves price-relevant prose
    // here when its hardcoded extractor failed to parse a number"). Storing it
    // alongside the stamp is what lets an admin or a future parser see WHAT was
    // unparseable, instead of only that something was.
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const ev = event();

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);
    expect(ev.raw_price_text).toBe(SNIPPET);
  });

  it("does NOT stamp when DeepSeek was short-circuited", async () => {
    const SNIPPET = uniqueSnippet();
    // SKIP_DEEPSEEK / no API key: nothing was learned, so nothing should be
    // suppressed — stamping here would silence the event for the whole TTL
    // without ever having asked.
    mockProcess.mockResolvedValue({
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: null,
    });
    const ev = event();

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(ev.price_asked_at).toBeUndefined();
    expect(ev.raw_price_text ?? null).toBeNull();
  });
});

describe("applyPriceAutoFix skips an event it already asked about", () => {
  it("makes NO DeepSeek call when the stamp is fresh", async () => {
    const SNIPPET = uniqueSnippet();
    const ev = event({ price_asked_at: new Date().toISOString() });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockProcess).not.toHaveBeenCalled();
  });

  it("re-asks once the stamp is older than the TTL", async () => {
    const SNIPPET = uniqueSnippet();
    // A venue can reprice, so suppression must not be permanent.
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const stale = new Date(Date.now() - (PRICE_ASK_TTL_DAYS + 1) * 86_400_000).toISOString();
    const ev = event({ price_asked_at: stale });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockProcess).toHaveBeenCalledTimes(1);
  });

  it("still skips just inside the TTL", async () => {
    const SNIPPET = uniqueSnippet();
    const fresh = new Date(Date.now() - (PRICE_ASK_TTL_DAYS - 1) * 86_400_000).toISOString();
    const ev = event({ price_asked_at: fresh });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockProcess).not.toHaveBeenCalled();
  });

  it("re-asks when the prose CHANGED, even inside the TTL", async () => {
    const SNIPPET = uniqueSnippet();
    // A different snippet is a different question — the source page was edited,
    // so the old verdict does not apply.
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const ev = event({
      price_asked_at: new Date().toISOString(),
      raw_price_text: "an older, different snippet",
    });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockProcess).toHaveBeenCalledTimes(1);
  });

  it("ignores an unparseable stamp rather than suppressing forever", async () => {
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const ev = event({ price_asked_at: "not-a-date" });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockProcess).toHaveBeenCalledTimes(1);
  });

  it("does not record a digest fix when skipping — nothing happened", async () => {
    const SNIPPET = uniqueSnippet();
    const ev = event({ price_asked_at: new Date().toISOString() });

    await applyPriceAutoFix(ev, "visitsg", SNIPPET);

    expect(mockRecordPriceFix).not.toHaveBeenCalled();
  });
});

describe("deployment safety — the column may not exist yet", () => {
  it("keeps price_asked_at OFF the event when the schema lacks it", async () => {
    // VERIFIED against production 2026-08-11: an upsert carrying an unknown
    // column does NOT degrade — PostgREST rejects the whole request ("Could not
    // find the 'price_asked_at' column of 'events' in the schema cache"), and
    // `upsertEvents` throws on that error, losing the ENTIRE batch. So the stamp
    // must be suppressible without a code change until the migration is applied.
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const prev = process.env.PRICE_ASKED_COLUMN;
    process.env.PRICE_ASKED_COLUMN = "0";
    try {
      const ev = event();
      await applyPriceAutoFix(ev, "visitsg", SNIPPET);

      expect(ev.price_asked_at).toBeUndefined();
      // The snippet is a pre-existing column, so it is still safe to write.
      expect(ev.raw_price_text).toBe(SNIPPET);
    } finally {
      if (prev === undefined) delete process.env.PRICE_ASKED_COLUMN;
      else process.env.PRICE_ASKED_COLUMN = prev;
    }
  });

  it("does not suppress a re-ask via a stamp it was told not to write", async () => {
    // With the column disabled the stamp can never be read back, so the skip
    // must fall through to the snippet comparison rather than silently
    // suppressing on a value that will never persist.
    const SNIPPET = uniqueSnippet();
    mockProcess.mockResolvedValue(oneSidedAnswer());
    const prev = process.env.PRICE_ASKED_COLUMN;
    process.env.PRICE_ASKED_COLUMN = "0";
    try {
      const ev = event({ price_asked_at: new Date().toISOString() });
      await applyPriceAutoFix(ev, "visitsg", SNIPPET);
      expect(mockProcess).toHaveBeenCalledTimes(1);
    } finally {
      if (prev === undefined) delete process.env.PRICE_ASKED_COLUMN;
      else process.env.PRICE_ASKED_COLUMN = prev;
    }
  });
});
