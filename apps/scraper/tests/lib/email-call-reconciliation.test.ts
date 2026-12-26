/**
 * Every paid call must land in some outcome the digest prints — or be named as
 * unaccounted.
 *
 * This is the check that would have surfaced most of what the 2026-09-05 digest
 * hid, without anyone reading tea leaves in an email:
 *
 *   - two eventbrite date calls marked `resolved`, appearing in NO section
 *     (their path never fed `recordDateAutoResolved`);
 *   - the gbtb occurrence answer discarded below the confidence gate, which
 *     took its own commit (bede869b) to become visible;
 *   - and before that, on 2026-08-14, two sistic `learn` calls carrying 15,402
 *     tokens that printed `resolved` having persisted nothing.
 *
 * All three are the same shape: the digest reports what each PATH volunteers,
 * and `recordDateAutoResolved` has one caller while four code paths resolve
 * dates. Nothing cross-checked the calls we PAID for against the outcomes we
 * SHOW. So a path that forgets to report is silently invisible, and the way we
 * find out is a token bill weeks later.
 *
 * Three kinds are excluded, and the digest says so in the line itself rather than
 * quietly narrowing the check (CLAUDE.md: no silent caps):
 *   - `category`, billed per batch, where confirming an existing category is a
 *     legitimate no-change outcome;
 *   - `occurrence`, whose success writes `_pendingOccurrences` and has no
 *     per-event row of its own;
 *   - `onsale`, whose success writes the release time and has none either (#569).
 */
import { describe, it, expect, vi } from "vitest";
import { unaccountedPaidCalls } from "../../src/lib/digest/report.js";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";

function digest(overrides: Partial<ScrapeDigest> = {}): ScrapeDigest {
  return {
    totalProcessed: 1752,
    date: {
      autoResolved: [],
      needsReview: [],
      rulesSaved: 0,
      activeRuleCount: 47,
      activeSourceCount: 7,
    },
    category: { fixed: [], rulesSaved: 0 },
    price: { fixed: [], rulesSaved: 0 },
    ruleSaveFailures: [],
    ...overrides,
  } as ScrapeDigest;
}

const call = (o: Partial<Record<string, unknown>>) => ({
  source: "eventbrite",
  kind: "date",
  title: "Professional Business Networking Session with BNI Ambitious Singapore",
  outcome: "resolved",
  ...o,
});

describe("unaccountedPaidCalls", () => {
  it("flags a resolved date call that appears in no section", () => {
    const d = digest({
      deepseek: { calls: [call({})] } as never,
    });

    expect(unaccountedPaidCalls(d).map((c) => c.title)).toEqual([
      "Professional Business Networking Session with BNI Ambitious Singapore",
    ]);
  });

  it("accepts a date call reported as auto-resolved", () => {
    const d = digest({
      date: {
        ...digest().date,
        autoResolved: [
          {
            title: "Professional Business Networking Session with BNI Ambitious Singapore",
            source: "eventbrite",
            time: "2026-09-10T00:00:00+00:00",
            ruleSaved: false,
          },
        ],
      },
      deepseek: { calls: [call({})] } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });

  it("accepts a date call reported as needing review", () => {
    const d = digest({
      date: {
        ...digest().date,
        needsReview: [
          {
            title: "The Rally On Tour",
            source: "sportshub",
            rawText: "Multiple dates",
            confidence: 95,
          },
        ],
      },
      deepseek: {
        calls: [call({ source: "sportshub", title: "The Rally On Tour" })],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });

  it("does not chase a call that already failed or truncated", () => {
    // Its own row says what happened; there is no missing outcome to find. The
    // check is for spend that produced NOTHING VISIBLE while claiming success.
    const d = digest({
      deepseek: {
        calls: [
          call({ outcome: "failed" }),
          call({ outcome: "truncated" }),
          call({ outcome: "low-confidence" }),
        ],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });

  it("excludes category batches and occurrence backstops by design", () => {
    const d = digest({
      deepseek: {
        calls: [
          call({ kind: "category", source: "category-batch", title: "15 events" }),
          call({ kind: "occurrence", source: "gbtb", title: "Race to Sustainability! 2026" }),
        ],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });

  it("accepts a learn call reported in the rule-learning verdicts", () => {
    const d = digest({
      deepseek: {
        calls: [call({ kind: "learn", source: "sistic", title: "dollar0926" })],
        learn_outcomes: [
          { source: "sistic", title: "dollar0926", saved: false, reason: "no-rule" },
        ],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });

  it("flags a learn call with no verdict — the 2026-08-14 shape", () => {
    const d = digest({
      deepseek: {
        calls: [call({ kind: "learn", source: "sistic", title: "dollar0926" })],
        learn_outcomes: [],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toHaveLength(1);
  });

  it("accepts a price call reported as fixed", () => {
    const d = digest({
      price: {
        fixed: [{ title: "Symphony Night", source: "sistic", min: 0, max: 88 }],
        rulesSaved: 0,
      } as never,
      deepseek: {
        calls: [call({ kind: "price", source: "sistic", title: "Symphony Night" })],
      } as never,
    });

    expect(unaccountedPaidCalls(d)).toEqual([]);
  });
});

describe("the reconciliation line in the rendered digest", () => {
  it("names the unaccounted calls and the check's boundary, in both parts", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "1" }) });
    vi.stubGlobal("fetch", fetchMock);
    process.env.RESEND_API_KEY = "test";
    process.env.ADMIN_EMAIL = "admin@example.com";

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest(
      digest({
        deepseek: {
          total_api_calls: 1,
          date_calls_by_source: { eventbrite: 1 },
          occurrence_calls_by_source: {},
          learn_calls_by_source: {},
          price_calls_by_source: {},
          date_cache_hits_by_source: {},
          category_batches: 0,
          category_events: 0,
          category_cache_hits_by_source: {},
          category_cache_title_hits_by_source: {},
          calls: [call({})],
        } as never,
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    for (const part of [body.text as string, body.html as string]) {
      expect(part).toContain("Paid calls with no reported outcome: 1");
      // The exclusions are stated, not silently applied.
      expect(part).toMatch(/excludes category \+ occurrence/);
      expect(part).toContain("BNI Ambitious Singapore");
    }

    vi.unstubAllGlobals();
  });
});
