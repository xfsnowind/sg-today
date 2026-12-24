/**
 * On-sale extraction: regex first, DeepSeek only as a fallback (#61 Task 5).
 *
 * 🚨 THE ORDER IS THE DESIGN, and it reverses the original plan. `onsale-parse`
 * reads 17 of 17 labelled release times across the 8 fixtures at zero cost, so
 * the model is reached for ONLY when the regex finds nothing and the signature
 * is non-empty — label-free prose, 1 of 8 pages. Steady state is ~0 calls.
 *
 * A model-first version was built and measured first: on all six ticketed
 * pages `reasoning_tokens` (up to 5910) consumed the output budget, the answer
 * truncated mid-object, and every page reported ZERO tiers while being billed
 * in full — byte-identical to "no page has a ladder". Raising `max_tokens` did
 * not help; reasoning expands to fill whatever it is given.
 *
 * 🚨 TIMEZONE, verified by execution and NOT by reading:
 *
 *   DateTime.fromISO("2026-09-11T12:00:00Z", { zone: "Asia/Singapore" })
 *     -> isValid: true, .hour === 20        <- 8h silent shift, no error signal
 *   DateTime.fromObject({...hour:12}, { zone: SGT }).toUTC().toISO()
 *     -> "2026-09-11T04:00:00.000Z"         <- correct
 *
 * `fromSGTWallClock` IS that first call, so any offset-bearing model output
 * ("...Z", "...+08:00") would be silently reinterpreted 8 hours late — and
 * `isValid` gives no hint. So the prompt demands integer COMPONENTS and we
 * build the instant with `fromObject`, which cannot carry an embedded offset.
 * The bug is removed by construction rather than guarded against.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

// `vi.hoisted` because vi.mock is lifted above every const — a plain
// `const fn = vi.fn()` is not initialised yet when the factory runs.
const { fetchDeepSeekJsonWithUsage } = vi.hoisted(() => ({
  fetchDeepSeekJsonWithUsage: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek.js", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return { ...actual, fetchDeepSeekJsonWithUsage };
});

import { extractOnSale } from "../../src/lib/onsale/onsale-extract.js";
import { onSaleInstantFromParts } from "../../src/lib/onsale/onsale-parse.js";
import { getStats, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";

// A labelled ladder — the regex path handles this with no API call.
const LABELLED_SIG =
  "Artist Presale | Start: 18 May 2026 : 10AM | End: 18 May 2026 : 11PM General Sale | " +
  "Start: 21 May 2026 : 12PM";

// Label-free prose — the only shape that reaches the model.
const PROSE_SIG =
  "In August of 2024, Mars also opened Los Angeles' brand-new arena, Intuit Dome. | " +
  "The artist presale and Live Nation presale for Singapore will start on Friday, " +
  "September 11 from 12pm to 11.59pm, while general onsale happens on Monday, " +
  "September 14 at 10am.";

// The remaining tests exercise the model branch directly, so they use prose.
const SIG = PROSE_SIG;

/** Cache miss on read, successful write. */
function mockCacheMiss() {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    }),
    upsert,
  });
  return upsert;
}

/** A cache that answers `error` to a read, a write or both. */
function mockCacheDown({ read = false, write = false }) {
  const error = { message: "canceling statement due to statement timeout" };
  mockFrom.mockReturnValue({
    select: () => ({
      eq: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: read ? error : null }) }),
      }),
    }),
    upsert: async () => ({ error: write ? error : null }),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
}

/** Cache hit carrying `row`. */
function mockCacheHit(row: Record<string, unknown>) {
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
        }),
      }),
    }),
    update: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        // supabase-js's builder is a lazy thenable: `.then()` is what issues
        // the request. Returning a real promise reproduces that faithfully
        // instead of hand-rolling `then` on a plain object.
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    }),
  });
}

function modelReturns(tiers: unknown[], confidence = 90) {
  fetchDeepSeekJsonWithUsage.mockResolvedValue({
    parsed: { tiers, confidence },
    usage: { prompt: 800, completion: 100, total: 900 },
    attempts: 1,
    timedOut: false,
  });
}

beforeEach(() => {
  mockFrom.mockReset();
  fetchDeepSeekJsonWithUsage.mockReset();
  resetStats();
  process.env.DEEPSEEK_API_KEY = "test-key";
});

describe("onSaleInstantFromParts", () => {
  it("converts SGT wall-clock parts to the right UTC instant", () => {
    // Bruno Mars' artist presale: SGT 12:00 on 11 Sep 2026 -> 04:00Z.
    expect(onSaleInstantFromParts({ year: 2026, month: 9, day: 11, hour: 12, minute: 0 })).toBe(
      "2026-09-11T04:00:00.000Z",
    );
  });

  it("rejects an impossible calendar date instead of rolling it over", () => {
    // 31 February must be null, not 3 March.
    expect(
      onSaleInstantFromParts({ year: 2026, month: 2, day: 31, hour: 12, minute: 0 }),
    ).toBeNull();
  });

  it("rejects out-of-range components", () => {
    expect(
      onSaleInstantFromParts({ year: 2026, month: 9, day: 11, hour: 25, minute: 0 }),
    ).toBeNull();
    expect(
      onSaleInstantFromParts({ year: 2026, month: 9, day: 11, hour: 24, minute: 0 }),
    ).toBeNull();
    expect(
      onSaleInstantFromParts({ year: 2026, month: 13, day: 1, hour: 9, minute: 0 }),
    ).toBeNull();
    expect(
      onSaleInstantFromParts({ year: 1990, month: 9, day: 11, hour: 9, minute: 0 }),
    ).toBeNull();
  });
});

describe("extractOnSale — regex first", () => {
  it("answers from the regex without calling DeepSeek at all", async () => {
    // 🚨 The cost property the whole redesign exists for.
    const upsert = mockCacheMiss();
    const r = await extractOnSale("sportshub", LABELLED_SIG, { title: "The Weeknd" });

    expect(r.tiers.length).toBeGreaterThan(0);
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
    expect(getStats().total_api_calls).toBe(0);
    // Still cached, so a later run does not even re-parse.
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("falls back to DeepSeek only when the regex finds nothing", async () => {
    mockCacheMiss();
    modelReturns([
      { label: "General Sale", start: { year: 2026, month: 9, day: 14, hour: 10, minute: 0 } },
    ]);

    // Prose with no `Start:` label — the one shape the regex cannot read.
    const r = await extractOnSale("sportshub", PROSE_SIG, { title: "Bruno Mars" });
    expect(fetchDeepSeekJsonWithUsage).toHaveBeenCalledTimes(1);
    expect(r.tiers).toHaveLength(1);
  });

  it("sends the MINIMISED text to the model, not the whole signature", async () => {
    // Prompt tokens are billed, and signature noise was measured to inflate
    // reasoning tokens 4.5x on top of that.
    mockCacheMiss();
    modelReturns([]);
    await extractOnSale("sportshub", PROSE_SIG, { title: "Bruno Mars" });

    const body = fetchDeepSeekJsonWithUsage.mock.calls[0][0] as {
      messages: { role: string; content: string }[];
    };
    const user = body.messages.find((m) => m.role === "user")!.content;
    expect(user).toContain("September 14");
    // The marketing prose that carries no date must not be paid for.
    expect(user).not.toContain("Intuit Dome");
  });

  it("does not call the model when there is nothing to ask about", async () => {
    // Regex found nothing AND no date-bearing fragment survives minimisation:
    // asking the model would spend tokens on a question with no input.
    const upsert = mockCacheMiss();
    const r = await extractOnSale("sportshub", "General Sale tickets available soon", {
      title: "x",
    });
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
    expect(r.tiers).toEqual([]);
    // Still a real answer — "checked, nothing extractable" — so it is cached.
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe("extractOnSale", () => {
  it("extracts every tier with its label and instant", async () => {
    mockCacheMiss();
    modelReturns([
      { label: "Artist Presale", start: { year: 2026, month: 5, day: 18, hour: 10, minute: 0 } },
      { label: "General Sale", start: { year: 2026, month: 5, day: 21, hour: 12, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "The Weeknd" });
    expect(r.tiers).toHaveLength(2);
    expect(r.tiers.map((t) => t.label)).toEqual(["Artist Presale", "General Sale"]);
    expect(r.tiers[0].startsAt).toBe("2026-05-18T02:00:00.000Z"); // SGT 10:00
  });

  it("picks the earliest FUTURE tier for on_sale_at, not the earliest overall", async () => {
    mockCacheMiss();
    const y = new Date().getUTCFullYear();
    modelReturns([
      // Long past — must not win even though it is earliest.
      { label: "Artist Presale", start: { year: 2020, month: 1, day: 1, hour: 10, minute: 0 } },
      { label: "General Sale", start: { year: y + 2, month: 6, day: 1, hour: 12, minute: 0 } },
      { label: "Late Release", start: { year: y + 3, month: 6, day: 1, hour: 12, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(new Date(r.onSaleAt!).getTime()).toBeGreaterThan(Date.now());
    expect(r.onSaleAt).toBe(`${y + 2}-06-01T04:00:00.000Z`);
    // All three tiers are still reported — the past ones are real history.
    expect(r.tiers).toHaveLength(3);
  });

  // 🚨 A PASSED RELEASE IS STILL A RELEASE. Tickets usually remain on sale
  // after the release date, so "opened 5 Jun" is real, useful information —
  // and discarding it makes the row indistinguishable from "we never read a
  // release time at all", which is what null already means.
  //
  // Measured on the 5 fixtures with a ladder: 4 of them (BTS, The Weeknd,
  // BIGBANG, Jay Chou) have EVERY tier in the past, so nulling them threw
  // away the release info on 80% of the pages this feature exists to read,
  // and their cards rendered no badge whatsoever.
  it("keeps the most recent PAST release when no tier is upcoming", async () => {
    mockCacheMiss();
    modelReturns([
      { label: "Artist Presale", start: { year: 2020, month: 1, day: 1, hour: 10, minute: 0 } },
      // The general sale opened later — that is the one still selling.
      { label: "General Sale", start: { year: 2020, month: 3, day: 5, hour: 12, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.onSaleAt).toBe("2020-03-05T04:00:00.000Z");
    expect(r.tiers).toHaveLength(2);
  });

  it("still prefers an upcoming tier over a past one", async () => {
    // A future release is the actionable fact; a past one is context.
    mockCacheMiss();
    const y = new Date().getUTCFullYear();
    modelReturns([
      { label: "Artist Presale", start: { year: 2020, month: 1, day: 1, hour: 10, minute: 0 } },
      { label: "General Sale", start: { year: y + 2, month: 6, day: 1, hour: 12, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.onSaleAt).toBe(`${y + 2}-06-01T04:00:00.000Z`);
  });

  it("keeps per-show ladders distinct (BIGBANG's two nights)", async () => {
    mockCacheMiss();
    const y = new Date().getUTCFullYear();
    modelReturns([
      {
        label: "V.I.P Membership Presale",
        showDate: `${y + 1}-10-17`,
        start: { year: y + 1, month: 8, day: 11, hour: 12, minute: 0 },
      },
      {
        label: "V.I.P Membership Presale",
        showDate: `${y + 1}-10-18`,
        start: { year: y + 1, month: 9, day: 1, hour: 16, minute: 0 },
      },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "BIGBANG" });
    expect(r.tiers).toHaveLength(2);
    expect(r.tiers.map((t) => t.showDate)).toEqual([`${y + 1}-10-17`, `${y + 1}-10-18`]);
  });

  // 🚨 The timezone trap, end to end. A model that ignores the schema and
  // emits an offset-bearing ISO must NOT silently land 8 hours late.
  it("refuses an offset-bearing ISO instead of reinterpreting it", async () => {
    mockCacheMiss();
    modelReturns([{ label: "General Sale", start: "2026-09-11T12:00:00Z" }]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    // Dropped, not shifted. A missing release time is visible and repairable;
    // a release time 8 hours wrong is neither.
    expect(r.tiers).toHaveLength(0);
    expect(r.onSaleAt).toBeNull();
  });

  // Stored, such an answer said "no release" for the 365 days of the cache, and the
  // digest called it a doubtful answer, not a failed one (#712).
  it.each([
    ["an ISO string for a start", [{ label: "General Sale", start: "2026-09-11T12:00:00" }]],
    [
      "numbers as text",
      [
        {
          label: "General Sale",
          start: { year: "2026", month: "9", day: "11", hour: "12", minute: "0" },
        },
      ],
    ],
    [
      "a day the calendar does not have",
      [{ label: "General Sale", start: { year: 2026, month: 9, day: 31, hour: 12, minute: 0 } }],
    ],
    ["no start at all", [{ label: "General Sale", date: "11 September 2026, 12pm" }]],
    ["a text for a tier", ["General Sale: 11 September 2026, 12pm"]],
    ["no tier but a null", [null]],
    [
      "a start without its label",
      [{ start: { year: 2026, month: 9, day: 11, hour: 12, minute: 0 } }],
    ],
    // The page names the time ("Thursday, October 22 at 12pm"), so it is not "to be announced".
    [
      "0 for a year the page leaves out",
      [{ label: "General Sale", start: { year: 0, month: 10, day: 22, hour: 12, minute: 0 } }],
    ],
    [
      "null for a year the page leaves out",
      [{ label: "General Sale", start: { year: null, month: 10, day: 22, hour: 12, minute: 0 } }],
    ],
    [
      "null for the minutes of an hour",
      [
        {
          label: "General Sale",
          start: { year: 2026, month: 10, day: 22, hour: 12, minute: null },
        },
      ],
    ],
  ])("is a failed call when no tier can be read: %s", async (_, tiers) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const upsert = mockCacheMiss();
    modelReturns(tiers);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });

    expect(r).toEqual({ onSaleAt: null, tiers: [], cached: false });
    expect(upsert).not.toHaveBeenCalled();
    expect(getStats().calls?.[0].outcome).toBe("failed");
    expect(getStats().token_usage_by_source?.sportshub?.onsale?.total).toBe(900);
  });

  // "General Sale: to be announced" is an answer. Asked again, it would say the
  // same and cost the same on every run.
  it.each([
    ["no start", null],
    ["a day without an hour", { year: 2026, month: 9, day: 11, hour: null, minute: null }],
    ["a month without a day", { year: 2026, month: 9, day: 0, hour: 0, minute: 0 }],
    ["the zeros of the prompt", { year: 0, month: 0, day: 0, hour: 0, minute: 0 }],
  ])("remembers a tier that is named without a time: %s", async (_, start) => {
    const upsert = mockCacheMiss();
    modelReturns([{ label: "General Sale", start, end: null }]);

    await extractOnSale("sportshub", SIG, { title: "x" });

    expect(upsert).toHaveBeenCalledTimes(1);
    expect(getStats().calls?.[0].outcome).toBe("low-confidence");
  });

  it("keeps the tiers that can be read next to one that cannot", async () => {
    const upsert = mockCacheMiss();
    modelReturns([
      { label: "Artist Presale", start: "2026-09-11T12:00:00" },
      { label: "General Sale", start: { year: 2026, month: 9, day: 14, hour: 10, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });

    expect(r.tiers.map((t) => t.label)).toEqual(["General Sale"]);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  // 🚨 Cost control — the entire point of the signature cache.
  it("issues no DeepSeek call when the cache already has the answer", async () => {
    mockCacheHit({
      on_sale_at: "2026-05-20T04:00:00.000Z",
      on_sale_tiers: [{ label: "General Sale", startsAt: "2026-05-20T04:00:00.000Z" }],
      confidence: 90,
      created_at: new Date().toISOString(),
      hit_count: 2,
    });

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.cached).toBe(true);
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
    expect(getStats().onsale_cache_hits_by_source).toEqual({ sportshub: 1 });
    expect(getStats().total_api_calls).toBe(0);
  });

  // A ladder is stored once and read every day: the presale of the first day is over
  // while the general sale is still to come (#841).
  describe("chooses the release from a stored ladder on the day it is read", () => {
    const [presale, general] = ["2027-01-05T02:00:00.000Z", "2027-01-08T02:00:00.000Z"];
    const tier = (label: string, startsAt: string | null) => ({ label, startsAt });
    beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
    afterEach(() => vi.useRealTimers());

    it.each([
      ["before the presale", "2027-01-04T00:00:00.000Z", presale],
      ["between the two", "2027-01-06T00:00:00.000Z", general],
      ["after the general sale", "2027-02-01T00:00:00.000Z", general],
    ])("%s", async (_, now, release) => {
      vi.setSystemTime(now);
      mockCacheHit({
        on_sale_at: presale,
        on_sale_tiers: [tier("Artist Presale", presale), tier("General Sale", general)],
        confidence: 100,
        created_at: "2027-01-03T19:00:00.000Z",
        hit_count: 2,
      });

      const r = await extractOnSale("sportshub", LABELLED_SIG, { title: "x" });
      expect(r).toMatchObject({ onSaleAt: release, cached: true });
      expect(r.tiers).toHaveLength(2);
    });

    it("the stored release stands when no tier has a time", async () => {
      vi.setSystemTime("2027-01-06T00:00:00.000Z");
      mockCacheHit({
        on_sale_at: presale,
        on_sale_tiers: [tier("General Sale", null)],
        confidence: 90,
        created_at: "2027-01-03T19:00:00.000Z",
        hit_count: 2,
      });

      const r = await extractOnSale("sportshub", LABELLED_SIG, { title: "x" });
      expect(r.onSaleAt).toBe(presale);
    });
  });

  // The cache also holds what the regex read and "no date in it": serving those
  // again saved no call, so the digest must not count them as avoided (#596).
  it.each([
    ["the regex can read", LABELLED_SIG],
    ["without a date", "Tickets on sale soon"],
  ])("does not count a cached text %s as a call avoided", async (_, signature) => {
    mockCacheHit({
      on_sale_at: null,
      on_sale_tiers: [],
      confidence: 100,
      created_at: new Date().toISOString(),
      hit_count: 2,
    });

    const r = await extractOnSale("sportshub", signature, { title: "x" });
    expect(r.cached).toBe(true);
    expect(getStats().onsale_cache_hits_by_source).toEqual({});
  });

  it("re-extracts when the release wording changes", async () => {
    mockCacheMiss();
    modelReturns([
      { label: "General Sale", start: { year: 2026, month: 5, day: 21, hour: 12, minute: 0 } },
    ]);

    // Different signature -> different hash -> cache miss -> fresh extraction.
    // Note the added fragment is LABELLED, so the regex now answers it and no
    // model call is needed: a wording change costs nothing when it is
    // machine-readable, which is the whole point of the regex-first order.
    const r = await extractOnSale("sportshub", `${SIG} | Extra Presale Start: 1 Dec 2026 : 10AM`, {
      title: "x",
    });
    expect(r.cached).toBe(false);
    expect(r.tiers.length).toBeGreaterThan(0);
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
  });

  // 🚨 Hard rule 1 — an empty signature costs nothing and caches nothing.
  it("neither calls nor caches for a page with no release wording", async () => {
    const upsert = mockCacheMiss();
    const r = await extractOnSale("sportshub", "", { title: "Pokémon RUN" });

    expect(r.onSaleAt).toBeNull();
    expect(r.tiers).toEqual([]);
    expect(r.cached).toBe(false);
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  // 🚨 Hard rule 2 — a confirmed "nothing upcoming" IS remembered.
  it("caches a confirmed no-upcoming-release verdict", async () => {
    const upsert = mockCacheMiss();
    modelReturns([]);

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.onSaleAt).toBeNull();
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("counts the call in total_api_calls and buckets its tokens", async () => {
    mockCacheMiss();
    modelReturns([
      { label: "General Sale", start: { year: 2026, month: 5, day: 21, hour: 12, minute: 0 } },
    ]);

    await extractOnSale("sportshub", SIG, { title: "The Weeknd" });
    const stats = getStats();
    expect(stats.onsale_calls_by_source).toEqual({ sportshub: 1 });
    expect(stats.total_api_calls).toBe(1);
    expect(stats.token_usage_by_source?.sportshub?.onsale?.total).toBe(900);
    expect(stats.calls?.[0].kind).toBe("onsale");
  });

  it("keeps the answer it paid for when the cache cannot store it", async () => {
    mockCacheDown({ write: true });
    modelReturns([
      { label: "General Sale", start: { year: 2026, month: 9, day: 14, hour: 10, minute: 0 } },
    ]);

    const r = await extractOnSale("sportshub", SIG, { title: "Bruno Mars" });

    expect(r.tiers.map((t) => t.startsAt)).toEqual(["2026-09-14T02:00:00.000Z"]);
    expect(r.onSaleAt).toBe("2026-09-14T02:00:00.000Z");
  });

  // The answer may be in the cache that cannot be read, and the stored row keeps
  // its release time, so the question waits for the next run.
  it("does not pay for a page again while the cache cannot be read", async () => {
    mockCacheDown({ read: true });

    const r = await extractOnSale("sportshub", SIG, { title: "Bruno Mars" });

    expect(r).toEqual({ onSaleAt: null, tiers: [], cached: false });
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
  });

  it("wraps the scraped text as untrusted input", async () => {
    mockCacheMiss();
    modelReturns([]);
    await extractOnSale("sportshub", SIG, { title: "x" });

    const body = fetchDeepSeekJsonWithUsage.mock.calls[0][0] as {
      messages: { role: string; content: string }[];
      max_tokens?: number;
    };
    const user = body.messages.find((m) => m.role === "user")!.content;
    expect(user).toContain("<untrusted_data>");
    // Bounded output, so a runaway generation cannot produce an unbounded bill
    // (one event once burned 10,750 tokens for nothing — 506e323b).
    expect(body.max_tokens).toBeGreaterThan(0);
  });

  it("records a failed outcome and does not cache when the model errors", async () => {
    const upsert = mockCacheMiss();
    fetchDeepSeekJsonWithUsage.mockResolvedValue({
      parsed: null,
      usage: { prompt: 800, completion: 0, total: 800 },
      attempts: 2,
      timedOut: false,
    });

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.onSaleAt).toBeNull();
    // 🚨 A failure must NOT be cached — that would freeze it for a year.
    expect(upsert).not.toHaveBeenCalled();
    // But it must still be BILLED in the digest: the tokens were spent.
    expect(getStats().calls?.[0].outcome).toBe("failed");
    expect(getStats().token_usage_by_source?.sportshub?.onsale?.total).toBe(800);
  });

  // 🚨 Regression guard for the defect the live run exposed. `max_tokens: 700`
  // made every one of six ticketed pages return `completion: 700` exactly —
  // truncated, unparseable JSON — so all six reported 0 tiers while the tokens
  // were billed. A cap that is too small does not degrade the feature, it
  // zeroes it out and reads as "no page has a ladder".
  it("caps output well above the largest observed completion", async () => {
    mockCacheMiss();
    modelReturns([]);
    await extractOnSale("sportshub", SIG, { title: "x" });

    const body = fetchDeepSeekJsonWithUsage.mock.calls[0][0] as { max_tokens: number };
    // Live measurements: Bruno Mars 682, Weeknd 1118, BTS 848/1099/1364 over
    // three identical calls. Sizing near the mean truncates on the unlucky run.
    expect(body.max_tokens).toBeGreaterThanOrEqual(4000);
  });

  it("reports a truncated response as truncated, with its tokens attributed (#566)", async () => {
    const upsert = mockCacheMiss();
    // What truncation actually looks like from here: unparseable body, but
    // usage present because the provider billed the generation.
    fetchDeepSeekJsonWithUsage.mockResolvedValue({
      parsed: null,
      usage: { prompt: 500, completion: 4000, total: 4500 },
      attempts: 1,
      timedOut: false,
      failure: "truncated",
    });

    const r = await extractOnSale("sportshub", SIG, { title: "BTS" });
    expect(r.tiers).toEqual([]);
    // Not cached — a cached truncation would freeze the failure for a year.
    expect(upsert).not.toHaveBeenCalled();
    // Visible and billed, so the digest shows spend with nothing to show for it
    // instead of a silent zero. `truncated` sends the reader to the ceiling;
    // `failed` would send them to the network or the prompt.
    expect(getStats().calls?.[0].outcome).toBe("truncated");
    expect(getStats().token_usage_by_source?.sportshub?.onsale?.total).toBe(4500);
    expect(getStats().onsale_calls_by_source).toEqual({ sportshub: 1 });
  });

  it("returns empty and does not throw when the API key is unset", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    mockCacheMiss();

    const r = await extractOnSale("sportshub", SIG, { title: "x" });
    expect(r.tiers).toEqual([]);
    expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
  });
});

/**
 * `extractOnSale` honours `SKIP_DEEPSEEK` (#76).
 *
 * `audit-local.sh` freezes DeepSeek with `SKIP_DEEPSEEK=1` while a key can
 * still be in the env, so the skip must win over the key: no request, no
 * counted call, and no cache row, because nothing was learned.
 */
describe("extractOnSale under SKIP_DEEPSEEK", () => {
  afterEach(() => {
    delete process.env.SKIP_DEEPSEEK;
  });

  it.each(["1", "true"])(
    "sends no request, counts no call and caches nothing when SKIP_DEEPSEEK=%s",
    async (value) => {
      process.env.SKIP_DEEPSEEK = value;
      const upsert = mockCacheMiss();
      modelReturns([]);

      const r = await extractOnSale("sportshub", PROSE_SIG, { title: "Bruno Mars Live" });

      expect(r).toEqual({ onSaleAt: null, tiers: [], cached: false });
      expect(fetchDeepSeekJsonWithUsage).not.toHaveBeenCalled();
      expect(getStats().total_api_calls).toBe(0);
      expect(upsert).not.toHaveBeenCalled();
    },
  );
});
