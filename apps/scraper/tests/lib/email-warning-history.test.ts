import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/email.js";

/**
 * The digest's warning lines carry their history (2026-12-08). The owner asked
 * why the same esplanade 404s and luma truncations arrived every morning: the
 * digest reported each run's state and could not say which lines were the
 * same as yesterday and which were new, so an unchanged line and a fresh break
 * looked alike. Nothing is hidden — every line still renders; it just says how
 * long it has been there and what changed.
 */
describe("digest warning history", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ADMIN_EMAIL = "admin@example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
  });

  type Health = NonNullable<ScrapeDigest["health"]>;

  async function send(health: Partial<Health>): Promise<{ subject: string; text: string }> {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", mockFetch);
    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest({
      totalProcessed: 0,
      date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      health: {
        failedSources: [],
        zeroFoundSources: [],
        zeroStreaks: {},
        occurrenceFallbackHits: 0,
        ...health,
      },
    });
    expect(mockFetch).toHaveBeenCalledOnce();
    return JSON.parse(mockFetch.mock.calls[0][1].body as string);
  }

  const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://e/p${i}`);

  // 2026-12-08: the 12 pages were in esplanade's sitemap with lastmods from
  // the week before, and 404ed to a browser too — announced, not yet live.
  // Three were already on sale through SISTIC. "Withdrawn" sent the reader
  // the wrong way.
  it("says a 404 page is not live — withdrawn or not yet published — and is re-requested", async () => {
    const { text } = await send({
      fetchFailures: [{ source: "esplanade", status: 404, count: 1, url: "https://e/a" }],
    });
    expect(text).toMatch(/Dead upstream links \(404[^\n]*not live/);
    expect(text).toMatch(/withdrawn, or not published yet/);
    expect(text).toMatch(/re-requested every run/);
  });

  it("marks a warning that the previous run did not report as NEW", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "esplanade",
          status: 404,
          count: 2,
          urls: ["https://e/a", "https://e/b"],
          urlCount: 2,
          history: { days: 1, atLeast: false, isNew: true },
        },
      ],
    });
    expect(text).toContain("esplanade: HTTP 404 ×2 — NEW since the last run");
  });

  it("says how many days a warning has run, and when its urls are unchanged", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "esplanade",
          status: 404,
          count: 12,
          urls: urls(5),
          urlCount: 12,
          history: {
            days: 3,
            atLeast: false,
            isNew: false,
            newUrls: [],
            newUrlCount: 0,
            goneUrlCount: 0,
          },
        },
      ],
    });
    expect(text).toContain("esplanade: HTTP 404 ×12 — 3 days running; same urls as the last run");
  });

  it("marks a streak that reaches past the stored history with +", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "esplanade",
          status: 404,
          count: 1,
          url: "https://e/a",
          history: {
            days: 4,
            atLeast: true,
            isNew: false,
            newUrls: [],
            newUrlCount: 0,
            goneUrlCount: 0,
          },
        },
      ],
    });
    expect(text).toContain("— 4+ days running");
  });

  it("lists the new urls first, tagged, and counts what went away", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "esplanade",
          status: 404,
          count: 12,
          urls: urls(5),
          urlCount: 12,
          history: {
            days: 3,
            atLeast: false,
            isNew: false,
            newUrls: ["https://e/new1", "https://e/new2"],
            newUrlCount: 2,
            goneUrlCount: 1,
          },
        },
      ],
    });
    expect(text).toContain(
      "esplanade: HTTP 404 ×12 — 3 days running; 2 new, 1 gone since the last run",
    );
    const block = text.slice(text.indexOf("esplanade: HTTP 404"));
    const listed = block
      .split("\n")
      .slice(1, 6)
      .map((l) => l.trim());
    expect(listed).toEqual([
      "https://e/new1 [new]",
      "https://e/new2 [new]",
      "https://e/p0",
      "https://e/p1",
      "https://e/p2",
    ]);
    // Still bounded, still says so: 12 urls, 5 shown.
    expect(block).toMatch(/\+7 more/);
  });

  // 2026-12-16: onepa's token 403 came back after two clean runs and both
  // the summary and the details called it "NEW since the last run" — the
  // second time in four days, the 18th zero since August.
  it("calls a warning that came back after a clear run RECURRING, not NEW", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "onepa",
          status: 403,
          count: 1,
          url: "https://www.onepa.gov.sg/-api/auth/user/anonymous-token",
          history: {
            days: 1,
            atLeast: false,
            isNew: true,
            recurrence: { earlierDays: 1, lastDay: "2026-12-13", windowDays: 8 },
          },
        },
      ],
    });
    const phrase = "RECURRING: reported on 2 of the last 8 days, last before today on 2026-12-13";
    expect(text).toContain(`onepa: HTTP 403 — ${phrase}`);
    expect(text).toContain(
      `onepa: the site refused our requests (HTTP 403), so those pages were not read. ${phrase}.`,
    );
    expect(text).not.toContain("NEW since the last run");
  });

  it("adds the earlier days to a streak that has broken before", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "onepa",
          status: 403,
          count: 1,
          url: "https://www.onepa.gov.sg/-api/auth/user/anonymous-token",
          history: {
            days: 3,
            atLeast: false,
            isNew: false,
            newUrls: [],
            newUrlCount: 0,
            goneUrlCount: 0,
            recurrence: { earlierDays: 2, lastDay: "2026-12-01", windowDays: 30 },
          },
        },
      ],
    });
    expect(text).toContain(
      "onepa: HTTP 403 — 3 days running; RECURRING: reported on 5 of the last 30 days, " +
        "last before this streak on 2026-12-01; same urls as the last run",
    );
  });

  it("keeps RECURRING on a source ceiling's summary line when it is back after a clear run", async () => {
    const { text } = await send({
      structureWarnings: [
        {
          source: "luma",
          selector: "__NEXT_DATA__ pageProps.initialEvents",
          detail: "listing truncated: tech category page holds only its first 25 events",
          truncation: "upstream",
          history: {
            days: 1,
            atLeast: false,
            isNew: true,
            recurrence: { earlierDays: 4, lastDay: "2026-12-10", windowDays: 30 },
          },
        },
      ],
    });
    expect(text).toContain(
      "luma: a listing is capped by the source itself; we deliberately read no further. " +
        "RECURRING: reported on 5 of the last 30 days, last before today on 2026-12-10.",
    );
  });

  it("says a same-day re-run reported it too, rather than '1 days running'", async () => {
    const { text } = await send({
      fetchFailures: [
        {
          source: "nlb",
          error: "timeout",
          count: 1,
          history: { days: 1, atLeast: false, isNew: false },
        },
      ],
    });
    expect(text).toContain("nlb: timeout — also in today's earlier run");
    expect(text).not.toContain("1 days running");
  });

  it("gives a truncation and a parser break their days too", async () => {
    const { text } = await send({
      structureWarnings: [
        {
          source: "luma",
          selector: "__NEXT_DATA__ pageProps.initialEvents",
          detail: "listing truncated: tech category page holds only its first 25 events",
          truncation: "upstream",
          history: { days: 5, atLeast: false, isNew: false },
        },
        {
          source: "sportshub",
          selector: "div.tkg-detail-card__group-info",
          detail: "Event Information panel not found on detail page",
          history: { days: 1, atLeast: false, isNew: true },
        },
      ],
    });
    expect(text).toContain(
      "luma: listing truncated: tech category page holds only its first 25 events — 5 days running",
    );
    expect(text).toContain(
      "sportshub: Event Information panel not found on detail page — NEW since the last run",
    );
  });

  it("names what cleared since the last run, even on an otherwise clean run", async () => {
    const { text, subject } = await send({
      warningHistory: { firstRun: false, cleared: ["esplanade: HTTP 404", "nlb: timeout"] },
    });
    expect(text).toMatch(
      /Cleared since the last run[^\n]*:\n {2}- esplanade: HTTP 404\n {2}- nlb: timeout/,
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  // Never silent: a history that cannot be read or written is itself a
  // failure, and without this line the missing marks would just look like
  // every warning was new.
  it("reports a history that could not be read", async () => {
    const { text } = await send({
      fetchFailures: [{ source: "esplanade", status: 404, count: 1, url: "https://e/a" }],
      warningHistory: { firstRun: false, readError: "relation missing", cleared: [] },
    });
    expect(text).toMatch(/Warning history could not be read \(relation missing\)/);
  });

  it("reports a run whose warnings could not be saved, even on a clean run", async () => {
    const { text } = await send({
      warningHistory: { firstRun: false, saveError: "permission denied", cleared: [] },
    });
    expect(text).toMatch(/this run's warnings were not saved \(permission denied\)/);
  });

  it("says the history starts with this run", async () => {
    const { text } = await send({
      fetchFailures: [{ source: "esplanade", status: 404, count: 1, url: "https://e/a" }],
      warningHistory: { firstRun: true, cleared: [] },
    });
    expect(text).toContain("Warning history starts with this run");
  });

  it("renders a warning without history exactly as before", async () => {
    const { text } = await send({
      fetchFailures: [
        { source: "heritage-fest", status: 403, count: 17, urls: urls(2), urlCount: 17 },
      ],
    });
    expect(text).toContain(
      "  - heritage-fest: HTTP 403 ×17\n      https://e/p0\n      https://e/p1\n      … +15 more",
    );
    expect(text).not.toContain("days running");
    expect(text).not.toContain("Warning history");
  });
});
