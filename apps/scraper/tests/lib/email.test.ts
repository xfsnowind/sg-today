import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import { deepseekStats } from "../helpers/deepseek-stats.js";

describe("sendScrapeDigest", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    delete process.env.RESEND_API_KEY;
    // Recipient present by default so the "sends" cases have a target (round-8
    // R8-1 removed the hardcoded personal-email fallback — the digest now
    // requires ADMIN_EMAIL). The dedicated skip test below deletes it.
    process.env.ADMIN_EMAIL = "admin@example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
  });

  function makeDigest(overrides: Partial<ScrapeDigest> = {}): ScrapeDigest {
    return {
      totalProcessed: 50,
      date: {
        autoResolved: [
          {
            title: "Jazz Night",
            source: "sistic",
            time: "2026-05-01T20:00:00+08:00",
            ruleSaved: true,
          },
        ],
        needsReview: [
          { title: "Mystery Event", source: "onepa", rawText: "TBD sometime", confidence: 30 },
        ],
        rulesSaved: 1,
      },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      ...overrides,
    };
  }

  it("skips sending when RESEND_API_KEY is not set", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips sending when ADMIN_EMAIL is not set — no hardcoded fallback (round-8 R8-1)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    delete process.env.ADMIN_EMAIL;
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips sending when nothing happened anywhere", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
      }),
    );

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends and renders a Scraper Health section for failed / zero-found sources (M7/L7)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    // Otherwise-empty digest — health alone must force the send.
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
        health: {
          failedSources: ["sportshub"],
          zeroFoundSources: ["nparks"],
          occurrenceFallbackHits: 3,
        },
      }),
    );

    expect(mockFetch).toHaveBeenCalledOnce();
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Scraper Health");
    expect(body.text).toContain("sportshub");
    expect(body.text).toContain("nparks");
    expect(body.text).toContain("Occurrence RPC fallback hits: 3");
  });

  it("reports a zero-found source's consecutive-day streak so day-1 and day-60 are distinguishable", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
        health: {
          failedSources: [],
          zeroFoundSources: ["esplanade", "sportshub"],
          zeroStreaks: { esplanade: 56, sportshub: 60 },
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // The streak is the whole point: a 60-day outage must not render
    // identically to a first-day blip, which is how this went unnoticed.
    // (Was "sportshub (60d)" until 2026-12-15, when the health section moved
    // to one plain-language summary line per signal.)
    expect(body.text).toContain("sportshub: 0 events for 60 days running.");
    expect(body.text).toContain("esplanade: 0 events for 56 days running.");
  });

  it("escalates the subject line when a zero-found streak crosses the alert threshold", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: {
          failedSources: [],
          zeroFoundSources: ["sportshub"],
          zeroStreaks: { sportshub: 60 },
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // A warning nobody can see in the inbox is a warning that gets ignored.
    expect(body.subject).toContain("ACTION REQUIRED");
  });

  it("still reports an expected-empty source instead of hiding it (activesg)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: {
          failedSources: [],
          zeroFoundSources: [],
          expectedEmptySources: ["activesg"],
          zeroStreaks: {},
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // Never silently drop a warning: activesg is separated from real breaks
    // so it stops diluting them, but it is still reported.
    expect(body.text).toContain("activesg");
    expect(body.text).toContain("Expected empty");
    // ...and it must NOT be presented as a silent selector break.
    const breakLine = body.text
      .split("\n")
      .find((l: string) => l.includes("possible silent selector break"));
    expect(breakLine).toBeUndefined();
  });

  it("reports source fetch failures (HTTP status) instead of swallowing them", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: {
          failedSources: [],
          zeroFoundSources: ["heritage-fest"],
          zeroStreaks: { "heritage-fest": 41 },
          fetchFailures: [
            { source: "heritage-fest", url: "https://www.heritage.sg/x", status: 403, count: 17 },
          ],
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // A 403 and "no events today" must never look the same in the digest.
    expect(body.text).toContain("Fetch failures");
    expect(body.text).toContain("403");
    expect(body.text).toContain("heritage-fest");
  });

  it("separates dead upstream links (404) from access blocks, and does not escalate on 404 alone", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: {
          failedSources: [],
          zeroFoundSources: [],
          zeroStreaks: {},
          // Real run 2026-08-24: esplanade's sitemap lists a withdrawn show.
          fetchFailures: [{ source: "esplanade", url: "https://x/y", status: 404, count: 3 }],
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Dead upstream links");
    // Upstream data rot is not something an operator can act on, so it must
    // not shout in the subject the way a 403 or a dry source does.
    expect(body.subject).not.toContain("ACTION REQUIRED");
    expect(body.text).not.toContain("upstream rejected the request");
  });

  it("names every url of an aggregated failure, not just the first", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: {
          failedSources: [],
          zeroFoundSources: [],
          zeroStreaks: {},
          // Real run 2026-12-06: three withdrawn esplanade pages, one row.
          fetchFailures: [
            {
              source: "esplanade",
              url: "https://www.esplanade.com/whats-on/2026/festival-winds-2026",
              urls: [
                "https://www.esplanade.com/whats-on/2026/festival-winds-2026",
                "https://www.esplanade.com/whats-on/2026/nostalgic-melodies-live-concert",
                "https://www.esplanade.com/whats-on/2026/sounds-of-japan-v-ten-years-on",
              ],
              urlCount: 3,
              status: 404,
              count: 3,
            },
            {
              source: "heritage-fest",
              url: "https://h/p0",
              urls: ["https://h/p0", "https://h/p1"],
              urlCount: 17,
              status: 403,
              count: 17,
            },
          ],
          occurrenceFallbackHits: 0,
        },
      }),
    );

    const text = JSON.parse(mockFetch.mock.calls[0][1].body as string).text as string;
    expect(text).toContain("esplanade: HTTP 404 ×3");
    expect(text).toContain("festival-winds-2026");
    expect(text).toContain("nostalgic-melodies-live-concert");
    expect(text).toContain("sounds-of-japan-v-ten-years-on");
    // A bounded list must say it is bounded, or 2 urls reads as the whole story.
    expect(text).toMatch(/\+15 more/);
  });

  it("does not render a health section when all sources are healthy", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        health: { failedSources: [], zeroFoundSources: [], occurrenceFallbackHits: 0 },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toContain("Scraper Health");
  });

  it("sends email via Resend API on success", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer re_test_key",
          "Content-Type": "application/json",
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.from).toContain("SG Today");
    expect(body.to).toBe("admin@example.com"); // ADMIN_EMAIL from beforeEach (R8-1: no hardcoded fallback)
    expect(body.subject).toContain("50 events");
    expect(body.subject).toContain("1 auto-fixed");
    expect(body.subject).toContain("1 need review");
    expect(body.text).toContain("Jazz Night");
    expect(body.text).toContain("Mystery Event");
  });

  it("renders three sections: Date / Category / Price", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Date \/ Time/);
    expect(body.text).toMatch(/Category/);
    expect(body.text).toMatch(/Price/);
  });

  it("renders empty Category section as 'reclassified: 0'", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/reclassified: 0/i);
  });

  it("renders 'Review at:' link with production URL fallback (not localhost) when NEXT_PUBLIC_SITE_URL is unset", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Review at: https:\/\/sgtoday\.sg\/admin\/review/);
    expect(body.text).not.toMatch(/localhost:3000/);
  });

  it("uses NEXT_PUBLIC_SITE_URL when set (overriding the production-URL fallback)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.NEXT_PUBLIC_SITE_URL = "https://staging.sgtoday.sg";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    try {
      const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
      await sendScrapeDigest(makeDigest());

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.text).toMatch(/Review at: https:\/\/staging\.sgtoday\.sg\/admin\/review/);
    } finally {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    }
  });

  it("renders empty Price section as 'Events corrected: 0' without stale issue-#6 placeholder", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Events corrected: 0/);
    expect(body.text).not.toMatch(/no price autofix yet/i);
    expect(body.text).not.toMatch(/issue #6/i);
  });

  it("omits the Rule Save Failures section when no failures", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest({ ruleSaveFailures: [] }));

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/Rule Save Failures/);
  });

  it("renders the Rule Save Failures section with source / pattern / field / message", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        ruleSaveFailures: [
          {
            source: "gbtb",
            patternName: "until_date_format",
            field: "date",
            errorMessage: 'null value in column "extract_logic" violates not-null constraint',
            errorDetails: "Failing row contains (...)",
          },
          {
            source: "meetup",
            patternName: "online_practice_format",
            field: "date",
            errorMessage: "invalid input syntax for type regex",
          },
        ],
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Rule Save Failures \(2\)/);
    expect(body.text).toContain("gbtb");
    expect(body.text).toContain("until_date_format");
    expect(body.text).toContain("not-null constraint");
    expect(body.text).toContain("meetup");
    expect(body.text).toContain("invalid input syntax for type regex");
  });

  it("renders every auto-resolved / needs-review / category / price entry without truncation", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const autoResolved = Array.from({ length: 15 }, (_, i) => ({
      title: `AutoEvent ${i + 1}`,
      source: "sistic",
      time: "2026-05-01T20:00:00+08:00",
      ruleSaved: false,
    }));
    const needsReview = Array.from({ length: 12 }, (_, i) => ({
      title: `ReviewEvent ${i + 1}`,
      source: "onepa",
      rawText: "TBD sometime",
      confidence: 30,
    }));
    const categoryFixed = Array.from({ length: 13 }, (_, i) => ({
      title: `CatEvent ${i + 1}`,
      source: "sistic",
      oldCategory: ["others"],
      newCategory: ["music"],
    }));
    const priceFixed = Array.from({ length: 14 }, (_, i) => ({
      title: `PriceEvent ${i + 1}`,
      source: "visitsg",
      oldPrice: { min: null, max: null, isFree: true },
      newPrice: { min: 10, max: 20, currency: "SGD" },
    }));

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved, needsReview, rulesSaved: 0 },
        category: { fixed: categoryFixed, rulesSaved: 0 },
        price: { fixed: priceFixed, rulesSaved: 0 },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    for (let i = 1; i <= 15; i++) expect(body.text).toContain(`AutoEvent ${i}`);
    for (let i = 1; i <= 12; i++) expect(body.text).toContain(`ReviewEvent ${i}`);
    for (let i = 1; i <= 13; i++) expect(body.text).toContain(`CatEvent ${i}`);
    for (let i = 1; i <= 14; i++) expect(body.text).toContain(`PriceEvent ${i}`);
    expect(body.text).not.toMatch(/and \d+ more/);
  });

  it("includes [rule saved] / [one-off] markers per auto-resolved entry", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: {
          autoResolved: [
            { title: "A", source: "sistic", time: "2026-05-01T19:00:00+08:00", ruleSaved: true },
            { title: "B", source: "nlb", time: "2026-05-01T10:00:00+08:00", ruleSaved: false },
          ],
          needsReview: [],
          rulesSaved: 1,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("[rule saved]");
    expect(body.text).toContain("[one-off]");
  });

  it("renders activeRuleCount / activeSourceCount in the Date section when provided", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: {
          autoResolved: [],
          needsReview: [],
          rulesSaved: 0,
          activeRuleCount: 113,
          activeSourceCount: 8,
        },
        ruleSaveFailures: [{ source: "x", patternName: "y", field: "date", errorMessage: "boom" }],
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Active rules in DB:\s*113.*8 sources/);
  });

  it("omits the active-rule line when activeRuleCount is undefined", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/Active rules in DB/);
  });

  // #275: a failed count read used to print "0 across 0 sources", a fall in a
  // baseline that should never fall.
  it("says the active-rule count could not be read when the read failed", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: {
          autoResolved: [],
          needsReview: [],
          rulesSaved: 0,
          activeRuleReadError: "JWT expired",
        },
        ruleSaveFailures: [{ source: "x", patternName: "y", field: "date", errorMessage: "boom" }],
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain(
      "Active rules in DB: could not be read from date_format_rules (JWT expired)",
    );
    expect(body.text).not.toMatch(/Active rules in DB: \d/);
  });

  // #275 review: a run whose only signal is the failed read must still send.
  it("sends the digest when the failed active-rule count read is its only content", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: {
          autoResolved: [],
          needsReview: [],
          rulesSaved: 0,
          activeRuleReadError: "JWT expired",
        },
      }),
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain(
      "Active rules in DB: could not be read from date_format_rules (JWT expired)",
    );
  });

  it("renders Category fixed entries when category.fixed is non-empty", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: {
          fixed: [
            {
              title: "Toastmasters Public Speaking",
              source: "meetup",
              oldCategory: ["others"],
              newCategory: ["workshops"],
            },
          ],
          rulesSaved: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Toastmasters Public Speaking");
    expect(body.text).toContain("[others]");
    expect(body.text).toContain("[workshops]");
  });

  it("handles failed send gracefully (no throw)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("handles network error gracefully (no throw)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("renders the DeepSeek section with date/category/price call breakdown", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 12, eventbrite: 8, onepa: 4 },
          category_batches: 3,
          category_events: 60,
          price_calls_by_source: { visitsg: 5, mandai: 2 },
          total_api_calls: 12 + 8 + 4 + 3 + 5 + 2,
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/DeepSeek API/);
    expect(body.text).toMatch(/Total API calls:\s*34/);
    // Date by source
    expect(body.text).toContain("sistic: 12");
    expect(body.text).toContain("eventbrite: 8");
    expect(body.text).toContain("onepa: 4");
    // Category
    expect(body.text).toMatch(/Batches:\s*3/);
    expect(body.text).toMatch(/Events:\s*60/);
    // Price by source
    expect(body.text).toContain("visitsg: 5");
    expect(body.text).toContain("mandai: 2");
  });

  it("includes DeepSeek total in the subject line when calls were made", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 5 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 5,
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.subject).toMatch(/5 DeepSeek/);
  });

  it("omits the DeepSeek section when stats are absent (deepseek=undefined)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/DeepSeek API/);
  });

  it("omits the DeepSeek section when total_api_calls=0 (SKIP_DEEPSEEK or no triggers)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: {},
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 0,
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/DeepSeek API/);
  });

  it("sends when only DeepSeek calls were made (no autofixes / failures)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 7 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 7,
        }),
      }),
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("renders the DeepSeek section on a cache-only run (no real calls, only cache hits)", async () => {
    // Regression: hasContent fires on cache hits, but the section render gate
    // was previously narrower (deepseekTotal > 0 only). On a fully warm cache
    // the email would be sent without the cache-hit lines that operators rely
    // on to verify the cache is paying off.
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
        deepseek: deepseekStats({
          date_calls_by_source: {},
          date_cache_hits_by_source: { sistic: 5, eventbrite: 4, onepa: 10 },
          category_batches: 0,
          category_events: 0,
          category_cache_hits_by_source: { sistic: 3 },
          price_calls_by_source: {},
          total_api_calls: 0,
        }),
      }),
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // Section rendered → operator sees per-source cache breakdowns.
    expect(body.text).toContain("──── DeepSeek API ────");
    expect(body.text).toContain("Date cache hits (saved): 19");
    expect(body.text).toContain("Category cache hits (saved): 3");
  });

  it("renders the per-event DeepSeek call log with source / kind / outcome / tokens", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 2 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: { visitsg: 1 },
          total_api_calls: 3,
          calls: [
            {
              source: "sistic",
              kind: "date",
              title: "Wicked The Musical",
              outcome: "resolved",
              usage: { prompt: 1000, completion: 240, total: 1240 },
            },
            {
              source: "sistic",
              kind: "date",
              title: "Jazz @ Esplanade",
              outcome: "low-confidence",
              usage: { prompt: 800, completion: 180, total: 980 },
            },
            {
              source: "visitsg",
              kind: "price",
              title: "Night Safari Trail",
              outcome: "resolved",
              usage: { prompt: 500, completion: 110, total: 610 },
            },
          ],
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Calls by event (3):");
    expect(body.text).toMatch(/sistic.*"Wicked The Musical".*date.*resolved.*1,240 tok/);
    expect(body.text).toMatch(/sistic.*"Jazz @ Esplanade".*date.*low-confidence.*980 tok/);
    expect(body.text).toMatch(/visitsg.*"Night Safari Trail".*price.*resolved.*610 tok/);
  });

  it("renders a call with no usage block as '?' tokens rather than NaN/undefined", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { onepa: 1 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 1,
          calls: [{ source: "onepa", kind: "date", title: "Mystery Event", outcome: "failed" }],
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/onepa.*"Mystery Event".*date.*failed.*\? tok/);
    expect(body.text).not.toMatch(/NaN|undefined/);
  });

  it("reports billed HTTP requests next to logical calls when retries happened", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 2 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 2,
          total_http_requests: 5,
          timed_out_calls: 1,
          timed_out_http_requests: 3,
          calls: [
            {
              source: "sistic",
              kind: "date",
              title: "Retried Event",
              outcome: "resolved",
              usage: { prompt: 900, completion: 1800, total: 2700 },
              attempts: 2,
            },
            {
              source: "sistic",
              kind: "date",
              title: "Timed Out Event",
              outcome: "failed",
              attempts: 3,
              timed_out: true,
            },
          ],
          total_tokens: { prompt: 900, completion: 1800, total: 2700 },
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // The provider bills per HTTP request; the logical-call count alone hid
    // 3 of the 5 requests on 2026-08-10.
    expect(body.text).toContain("Total API calls: 2");
    expect(body.text).toMatch(/HTTP requests billed: 5/);
    // Fully-timed-out calls are pure waste — surfaced explicitly.
    expect(body.text).toMatch(/timed out: 1 call.*3 requests/i);
    // Per-row: the retried call shows its attempt count.
    expect(body.text).toMatch(/"Retried Event".*×2/);
    // A timed-out row must not read as a free call.
    expect(body.text).toMatch(/"Timed Out Event".*×3.*timeout/i);
  });

  it("omits the HTTP-request line when every call was a single attempt", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 2 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 2,
          total_http_requests: 2,
          timed_out_calls: 0,
          timed_out_http_requests: 0,
          calls: [
            {
              source: "sistic",
              kind: "date",
              title: "Clean One",
              outcome: "resolved",
              usage: { prompt: 400, completion: 800, total: 1200 },
              attempts: 1,
            },
          ],
          total_tokens: { prompt: 400, completion: 800, total: 1200 },
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    // No retries -> the extra line is noise.
    expect(body.text).not.toMatch(/HTTP requests billed/);
    expect(body.text).not.toMatch(/timed out/i);
    // And a 1-attempt row stays clean (no "×1" clutter).
    expect(body.text).not.toMatch(/"Clean One".*×1/);
  });

  it("renders token usage per source split by kind, plus a grand total", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 12 },
          category_batches: 2,
          category_events: 30,
          price_calls_by_source: { visitsg: 4 },
          total_api_calls: 18,
          token_usage_by_source: {
            sistic: { date: { calls: 12, prompt: 15100, completion: 3300, total: 18400 } },
            visitsg: { price: { calls: 4, prompt: 5100, completion: 1120, total: 6220 } },
            "category-batch": {
              category: { calls: 2, prompt: 8200, completion: 1300, total: 9500 },
            },
          },
          total_tokens: { prompt: 28400, completion: 5720, total: 34120 },
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Tokens by source:");
    // Per source × kind, largest first.
    expect(body.text).toMatch(/sistic.*date.*12 calls.*18,400.*15,100.*3,300/);
    expect(body.text).toMatch(/category-batch.*category.*2 calls.*9,500/);
    expect(body.text).toMatch(/visitsg.*price.*4 calls.*6,220/);
    // Grand total.
    expect(body.text).toMatch(/TOTAL.*34,120.*28,400.*5,720/);
  });

  it("includes the token total in the DeepSeek section header when usage is known", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 12 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 12,
          total_tokens: { prompt: 28400, completion: 5720, total: 34120 },
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/Total tokens:\s*34,120\s*\(in 28,400 \/ out 5,720\)/);
  });

  it("omits the token lines entirely when no usage was reported (legacy stats shape)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 3 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 3,
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("──── DeepSeek API ────");
    expect(body.text).not.toContain("Total tokens:");
    expect(body.text).not.toContain("Tokens by source:");
    expect(body.text).not.toContain("Calls by event");
  });

  it("renders every call-log entry without truncation (large run)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const calls = Array.from({ length: 60 }, (_, i) => ({
      source: "sistic",
      kind: "date" as const,
      title: `Event ${i}`,
      outcome: "resolved" as const,
      usage: { prompt: 10, completion: 2, total: 12 },
    }));

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        deepseek: deepseekStats({
          date_calls_by_source: { sistic: 60 },
          category_batches: 0,
          category_events: 0,
          price_calls_by_source: {},
          total_api_calls: 60,
          calls,
        }),
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Calls by event (60):");
    expect(body.text).toContain("Event 0");
    expect(body.text).toContain("Event 59");
  });

  it("includes runLabel in subject when provided as second argument", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest(), "Fast scrape");

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.subject).toContain("Fast scrape");
    expect(body.subject).not.toMatch(/\bScrape:/);
  });

  it("falls back to generic 'Scrape' subject when runLabel is omitted", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.subject).toMatch(/\bScrape:/);
  });

  it("sends when only ruleSaveFailures is non-empty (failures alone trigger email)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [
          {
            source: "sistic",
            patternName: "x",
            field: "date",
            errorMessage: "boom",
          },
        ],
      }),
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  /**
   * The "ticket releases in the next 7 days" section (#61).
   *
   * This is the payoff of the whole issue, and it is the part only #61 made
   * possible: SISTIC lists an event only AFTER its sale opens, so under #60
   * alone the section would have been permanently empty.
   */
  describe("upcoming ticket releases", () => {
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

    async function send(digest: ScrapeDigest) {
      process.env.RESEND_API_KEY = "re_test_key";
      const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
      vi.stubGlobal("fetch", mockFetch);
      const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
      await sendScrapeDigest(digest);
      return mockFetch;
    }

    it("lists a release opening inside the window", async () => {
      const mockFetch = await send(
        makeDigest({
          upcomingReleases: [
            {
              title: "Bruno Mars - The Romantic Tour",
              source: "sportshub",
              on_sale_at: inDays(3),
              on_sale_tiers: null,
            },
          ],
        }),
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.html).toContain("Bruno Mars");
      expect(body.html).toContain("Ticket releases in the next 7 days");
    });

    // 2026-11-14 digest: the section was pushed into the TEXT sections as an
    // HTML string, so the text part carried raw <h2>/<ul>/<li> tags and the
    // HTML part escaped them into its monospace block — the operator read
    // "<li style=...><strong>Once Upon A World</strong>" as literal text.
    it("renders real markup in the HTML part and plain lines in the text part", async () => {
      const mockFetch = await send(
        makeDigest({
          upcomingReleases: [
            {
              title: "Bruno Mars - The Romantic Tour",
              source: "sportshub",
              on_sale_at: inDays(3),
              on_sale_tiers: null,
            },
          ],
        }),
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.html).toContain("<strong>Bruno Mars - The Romantic Tour</strong>");
      expect(body.html).not.toMatch(/&lt;(?:h2|ul|li|strong)/);
      expect(body.text).not.toMatch(/<(?:h2|ul|li|strong|span)\b/);
      expect(body.text).toContain("──── 🎟 Ticket releases in the next 7 days ────");
      expect(body.text).toContain("Bruno Mars - The Romantic Tour (sportshub)");
    });

    // 🚨 The anti-noise rule. Most days nothing releases within a week (2 of
    // 34 live pages carry a future release at all), so a heading that always
    // appeared would read as background and stop being read — the "day 1 and
    // day 60 render the same line" failure CLAUDE.md rule 3 describes.
    it("renders no heading at all when nothing is upcoming", async () => {
      const mockFetch = await send(makeDigest({ upcomingReleases: [] }));
      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.html).not.toContain("Ticket releases");
    });

    it("omits the section entirely when the field is absent", async () => {
      // An older caller simply has no field.
      const mockFetch = await send(makeDigest());
      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.html).not.toContain("Ticket releases");
    });

    // #825: a failed read looked the same as a week without a release.
    it("says so when the releases could not be read, also on a silent run", async () => {
      const mockFetch = await send(
        makeDigest({
          date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
          category: { fixed: [], rulesSaved: 0 },
          price: { fixed: [], rulesSaved: 0 },
          ruleSaveFailures: [],
          upcomingReleases: { readError: "<title>502</title>" },
        }),
      );

      expect(mockFetch).toHaveBeenCalledOnce();
      const { html, text } = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(text).toContain(
        "──── 🎟 Ticket releases in the next 7 days ────\n" +
          "Could not be read from the events table (<title>502</title>)",
      );
      expect(html).toContain("Ticket releases in the next 7 days");
      expect(html).toContain("Could not be read from the events table (&lt;title&gt;502");
    });

    // An upcoming release is context on a run the operator is already
    // reading, not a reason to wake them on an otherwise silent run.
    it("does not by itself make a silent run send", async () => {
      process.env.RESEND_API_KEY = "re_test_key";
      const mockFetch = vi.fn();
      vi.stubGlobal("fetch", mockFetch);
      const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
      await sendScrapeDigest(
        makeDigest({
          date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
          category: { fixed: [], rulesSaved: 0 },
          price: { fixed: [], rulesSaved: 0 },
          ruleSaveFailures: [],
          upcomingReleases: [
            {
              title: "Bruno Mars",
              source: "sportshub",
              on_sale_at: inDays(3),
              on_sale_tiers: null,
            },
          ],
        }),
      );

      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});

/**
 * A structural parser break must appear in the digest (2026-08-26).
 *
 * It is a third failure category, distinct from the two already reported: the
 * fetch succeeded (200, full body) and the source still yields events from its
 * other signals, so neither `fetchFailures` nor `zeroFoundSources` fires — yet
 * one extractor has silently stopped contributing and data quality quietly
 * reverts. That is exactly the shape that hid the June 2026 AEM rebuild for 60
 * days, so it gets its own line and its own escalation.
 */
/**
 * A structural parser break must appear in the digest (2026-08-26).
 *
 * It is a third failure category, distinct from the two already reported: the
 * fetch succeeded (200, full body) and the source still yields events from its
 * other signals, so neither `fetchFailures` nor `zeroFoundSources` fires — yet
 * one extractor has silently stopped contributing and data quality quietly
 * reverts. That is exactly the shape that hid the June 2026 AEM rebuild for 60
 * days, so it gets its own line and its own subject escalation.
 */
describe("digest — parser structure warnings", () => {
  const WARNING = {
    source: "sportshub",
    selector: "i.icon-calendar inside .tkg-detail-card__group-info",
    detail: "panel present but no calendar row — date markup changed",
    sample: '<p class="detail-label">Dates</p>',
    count: 31,
  };

  // Local factory: the suite above scopes its own `makeDigest` privately.
  const digest = (over: Record<string, unknown> = {}) =>
    ({
      totalProcessed: 100,
      date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      ...over,
    }) as unknown as ScrapeDigest;

  const health = (over: Record<string, unknown> = {}) => ({
    failedSources: [],
    zeroFoundSources: [],
    occurrenceFallbackHits: 0,
    structureWarnings: [WARNING],
    ...over,
  });

  beforeEach(() => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ADMIN_EMAIL = "ops@example.com";
  });

  it("names the source, the detail, the selector and the count", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(digest({ health: health() }));

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/structure changed/i);
    expect(body.text).toContain("sportshub");
    expect(body.text).toContain("icon-calendar");
    expect(body.text).toContain("×31");
  });

  it("includes the markup sample so the new shape is visible from the email", async () => {
    // Without it the operator must re-fetch the page to learn what changed.
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(digest({ health: health() }));

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("detail-label");
    // And it must say what to do — loosening the selector is the wrong fix.
    expect(body.text).toMatch(/do not loosen/i);
  });

  it("escalates the subject — a silent quality regression is not background noise", async () => {
    const { hasEscalatedHealth } = await import("../../src/lib/digest/health-summary.js");
    expect(hasEscalatedHealth(health() as ScrapeDigest["health"])).toBe(true);
  });

  // 2026-10-13 digest: the banner read "dry 3+ days: natgallery" while the body
  // said natgallery (1d). The subject escalated on the structure warnings, and
  // the headline blamed every zero source for a streak none of them had.
  it("headline names the escalation's real cause, not a streak nobody has", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      digest({
        health: health({ zeroFoundSources: ["natgallery"], zeroStreaks: { natgallery: 1 } }),
      }),
    );
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    const line = (body.text as string).split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain("parser structure changed: sportshub");
    expect(line).not.toMatch(/dry \d\+ days/);
    expect(body.html).not.toMatch(/dry \d\+ days/);
  });

  it("headline lists only the sources whose streak reached the threshold", async () => {
    const { ZERO_STREAK_ALERT_DAYS } = await import("../../src/lib/digest/health-summary.js");
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      digest({
        health: health({
          structureWarnings: [],
          zeroFoundSources: ["natgallery", "mandai"],
          zeroStreaks: { natgallery: 1, mandai: ZERO_STREAK_ALERT_DAYS },
        }),
      }),
    );
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    const line = (body.text as string).split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain(`dry ${ZERO_STREAK_ALERT_DAYS}+ days: mandai`);
    expect(line).not.toContain("natgallery");
  });

  it("says nothing when no parser reported a mismatch", async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      digest({
        health: health({ structureWarnings: [] }),
        date: {
          autoResolved: [{ title: "x", source: "y", time: "z" }],
          needsReview: [],
          rulesSaved: 0,
        },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/structure changed/i);
  });
});

/**
 * A truncated listing is NOT a parser break. 2026-12-06's digest filed luma's
 * four "listing truncated" lines under "Parser structure changed … an extractor
 * stopped matching" and told the operator to "UPDATE the selectors" — neither
 * is true: the extractor matched, the page just holds fewer items than the
 * source has. And because every structure warning escalated the subject, a
 * ceiling that applies EVERY run turned every subject into ACTION REQUIRED,
 * which is how an escalation stops meaning anything.
 *
 * Who set the limit decides the escalation, the same way a 404 (no action) and
 * a 403 (act) already split:
 *   - "upstream": the page itself holds only N and going past it is ruled out
 *     (luma: the paginated discover API is off-limits under Luma's ToS). Reported
 *     every run, in the body and the at-a-glance line — never hidden — but there
 *     is nothing to act on, so it does not escalate.
 *   - "chosen": we stop there every day on purpose (onepa's 20 pages, #805).
 *     Reported every run with how far the run read, and does not escalate.
 *   - "budget": OUR fetch cap cut the list (esplanade's MAX_DETAIL_FETCHES). We
 *     are dropping events we could fetch, so it escalates.
 */
describe("digest — listing truncation", () => {
  const UPSTREAM = {
    source: "luma",
    selector: "discover/singapore/tech __NEXT_DATA__ pageProps.initialEvents",
    detail: "listing truncated: tech category page holds only its first 25 events",
    url: "https://luma.com/discover/singapore/tech",
    truncation: "upstream" as const,
  };
  const CHOSEN = {
    source: "onepa",
    selector: "listing pages (MAX_PAGES)",
    detail: "read 20 of 39 listing pages, by choice: the rest comes into reach by itself",
    truncation: "chosen" as const,
  };
  const BUDGET = {
    source: "esplanade",
    selector: "sitemap event URLs (MAX_DETAIL_FETCHES)",
    detail: "listing truncated: 1164 candidate detail pages, fetch budget 1200 read 1200",
    truncation: "budget" as const,
  };
  const BREAK = {
    source: "sportshub",
    selector: "i.icon-calendar inside .tkg-detail-card__group-info",
    detail: "panel present but no calendar row — date markup changed",
  };

  const digest = (structureWarnings: unknown[]) =>
    ({
      totalProcessed: 100,
      date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      health: {
        failedSources: [],
        zeroFoundSources: [],
        occurrenceFallbackHits: 0,
        structureWarnings,
      },
    }) as unknown as ScrapeDigest;

  beforeEach(() => {
    vi.resetModules();
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ADMIN_EMAIL = "ops@example.com";
  });

  async function send(structureWarnings: unknown[]) {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(digest(structureWarnings));
    return JSON.parse(mockFetch.mock.calls[0][1].body as string) as {
      subject: string;
      text: string;
      html: string;
    };
  }

  it("files a truncation under its own heading, not 'Parser structure changed'", async () => {
    const body = await send([UPSTREAM]);
    expect(body.text).toContain("Listing truncated");
    expect(body.text).toContain("tech category page holds only its first 25");
    expect(body.text).toContain("https://luma.com/discover/singapore/tech");
    expect(body.text).not.toMatch(/structure changed/i);
    // The selector matched — telling the operator to rewrite it is wrong advice.
    expect(body.text).not.toMatch(/UPDATE the selectors/);
  });

  it("an upstream ceiling is reported but does not escalate the subject", async () => {
    const body = await send([UPSTREAM]);
    expect(body.subject).not.toContain("ACTION REQUIRED");
    const { hasEscalatedHealth } = await import("../../src/lib/digest/health-summary.js");
    expect(hasEscalatedHealth(digest([UPSTREAM]).health)).toBe(false);
    // Never hidden: the at-a-glance line still names it.
    const line = body.text.split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain("listing truncated: luma");
  });

  it("a limit we chose is reported with how far the run read, and does not escalate", async () => {
    const body = await send([UPSTREAM, CHOSEN]);
    expect(body.subject).not.toContain("ACTION REQUIRED");
    const line = body.text.split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain(
      "listing truncated: luma (upstream ceiling, no action); " +
        "listing truncated: onepa (our own limit, no action)",
    );
    expect(body.text).toMatch(/No action needed[\s\S]*onepa: read 20 of 39 listing pages/);
    const details = body.text.slice(body.text.indexOf("Listing truncated"));
    expect(details).toContain("onepa: read 20 of 39 listing pages");
    expect(details).toContain("A limit we chose");
    expect(details).not.toMatch(/raise the cap/i);
  });

  it("a truncation by our own fetch budget escalates — events we could fetch are dropped", async () => {
    const body = await send([BUDGET]);
    expect(body.subject).toContain("ACTION REQUIRED");
    const line = body.text.split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain("fetch budget");
    expect(line).toContain("esplanade");
    // Says what the action is, since this one has one.
    expect(body.text).toMatch(/raise the cap|narrow the candidates/i);
  });

  it("a real break alongside a ceiling keeps both sections and names the break first", async () => {
    const body = await send([UPSTREAM, BREAK]);
    expect(body.subject).toContain("ACTION REQUIRED");
    expect(body.text).toMatch(/Parser structure changed/);
    expect(body.text).toContain("Listing truncated");
    const line = body.text.split("\n").find((l) => l.includes("▸ Health:"));
    expect(line).toContain("parser structure changed: sportshub");
    expect(line).not.toContain("luma");
    // The selector advice belongs to the break, and only to the break.
    const breakSection = body.text.slice(
      body.text.indexOf("Parser structure changed"),
      body.text.indexOf("Listing truncated"),
    );
    expect(breakSection).toContain("sportshub");
    expect(breakSection).not.toContain("luma");
  });
});
