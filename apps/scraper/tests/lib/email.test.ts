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
      autoResolved: [{ title: "Jazz Night", source: "sistic", time: "20:00", ruleSaved: true }],
      needsReview: [
        { title: "Mystery Event", source: "onepa", rawText: "TBD sometime", confidence: 30 },
      ],
      newRules: 1,
      ...overrides,
    };
  }

  it("skips sending when RESEND_API_KEY is not set", async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    // Need to re-import to pick up env changes
    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest());

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips sending when digest has no autoResolved or needsReview", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest({ autoResolved: [], needsReview: [] }));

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

  it("handles failed send gracefully (no throw)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");

    // Should not throw
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("handles network error gracefully (no throw)", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    const { sendScrapeDigest } = await import("../../src/lib/email.js");

    // Should not throw
    await expect(sendScrapeDigest(makeDigest())).resolves.toBeUndefined();
  });

  it("includes rule saved indicator in auto-resolved list", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(
      makeDigest({
        autoResolved: [
          { title: "Event A", source: "sistic", time: "19:00", ruleSaved: true },
          { title: "Event B", source: "nlb", time: "10:00", ruleSaved: false },
        ],
      }),
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("[rule saved]");
    expect(body.text).toContain("[one-off]");
  });

  it("sends only with needsReview and no autoResolved", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest({ autoResolved: [] }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).not.toContain("Auto-Resolved");
    expect(body.text).toContain("Needs Manual Review");
  });

  it("sends only with autoResolved and no needsReview", async () => {
    process.env.RESEND_API_KEY = "re_test_key";

    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(makeDigest({ needsReview: [] }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.text).toContain("Auto-Resolved");
    expect(body.text).not.toContain("Needs Manual Review");
  });
});
