import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/email.js";

describe("sendScrapeDigest", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest());

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips sending when nothing happened anywhere", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

  it("sends email via Resend API on success", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
    expect(body.to).toBe("xfsnowind@gmail.com");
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/reclassified: 0/i);
  });

  it("renders empty Price section with '#6' placeholder", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toMatch(/no price autofix yet.*#6/i);
  });

  it("omits the Rule Save Failures section when no failures", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest({ ruleSaveFailures: [] }));

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/Rule Save Failures/);
  });

  it("renders the Rule Save Failures section with source / pattern / field / message", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

  it("truncates auto-resolved list at 10 entries with 'and N more'", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const autoResolved = Array.from({ length: 15 }, (_, i) => ({
      title: `Event ${i + 1}`,
      source: "sistic",
      time: "2026-05-01T20:00:00+08:00",
      ruleSaved: false,
    }));

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(
      makeDigest({
        date: { autoResolved, needsReview: [], rulesSaved: 0 },
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Event 1");
    expect(body.text).toContain("Event 10");
    expect(body.text).not.toContain("Event 11");
    expect(body.text).toMatch(/and 5 more/);
  });

  it("includes [rule saved] / [one-off] markers per auto-resolved entry", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest());

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toMatch(/Active rules in DB/);
  });

  it("renders Category fixed entries when category.fixed is non-empty", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("handles network error gracefully (no throw)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("sends when only ruleSaveFailures is non-empty (failures alone trigger email)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
});
