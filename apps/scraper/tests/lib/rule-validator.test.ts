/**
 * Tests for validateRuleBeforePersist (I8 — pre-persist rule validation).
 *
 * P0c (NParks midnight-time placeholder) was caused by a poisoned
 * date_format_rules row that DeepSeek learned with confidence ≥ 80 but
 * whose extract_logic mis-derived the time (returned "00:00"). The
 * consumer-side guard in sources/nparks.ts (commit 2881b7a) rejects such
 * rules at *read* time. This validator closes the *write*-side gap by
 * replaying every candidate rule against ≥2 historical raw_date_text
 * samples for the same source before persisting it.
 *
 * Failure modes tested (each rejects the rule):
 *   a. Rule produces start = "00:00" (the smoking-gun midnight-time pattern
 *      from P0c) — now caught by the self-check.
 *   b. Rule produces a non-midnight time that disagrees with the
 *      already-verified start_time on a MATCHED sample row by > 30 min.
 *   c. Rule throws / fails to match its own learned example.
 *   d. (Inverse, accept path): rule round-trips its example and contradicts
 *      no matched sample.
 *
 * NOTE: the match-RATE quorum this file originally pinned (≥2 of 3) was removed
 * on 2026-08-10 — see the BEHAVIOUR CHANGE comments below and the rationale in
 * rule-validator-selfcheck.test.ts. Conservative-accept still bootstraps a new
 * source, but only for a rule that passes its own self-check.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { supabaseFromMock } = vi.hoisted(() => ({
  supabaseFromMock: vi.fn(),
}));

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: supabaseFromMock,
  },
}));

import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";

interface HistoricalSample {
  raw_date_text: string;
  start_time: string;
  review_status: string | null;
}

function mockHistoricalSamples(samples: HistoricalSample[]) {
  supabaseFromMock.mockImplementation((table: string) => {
    if (table === "events") {
      // Chain: .select(...).eq(...).not(...).not(...).in(...).order(...).limit(...)
      const chain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        not: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: samples, error: null }),
      };
      return chain;
    }
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
  });
}

// Shape compatible with saveRule input (the DeepSeek `rule` field).
type SaveRuleInput = {
  pattern_name: string;
  regex_pattern: string;
  extract_function: string;
  examples: string[];
};

const midnightRule: SaveRuleInput = {
  pattern_name: "poisoned_midnight",
  regex_pattern: ".*",
  extract_function: `
    const dateMatch = text.match(/(\\d{1,2})\\s+(\\w+)\\s+(\\d{4})/);
    if (!dateMatch) return null;
    return { date: "2026-06-21", start: "00:00", end: null, endDate: null };
  `,
  examples: ["21 June 2026 10:00 AM"],
};

const disagreeRule: SaveRuleInput = {
  pattern_name: "disagree_with_samples",
  regex_pattern: ".*",
  extract_function: `
    return { date: "2026-06-21", start: "14:00", end: null, endDate: null };
  `,
  examples: ["any text"],
};

const throwingRule: SaveRuleInput = {
  pattern_name: "broken_no_match",
  regex_pattern: "this_anchor_will_never_match_anything_xyz_zzzz",
  extract_function: `return null;`,
  examples: ["whatever"],
};

const goodRule: SaveRuleInput = {
  pattern_name: "good_rule",
  regex_pattern: "(\\d{1,2}):(\\d{2})",
  extract_function: `
    const m = text.match(/(\\d{1,2}):(\\d{2})/);
    if (!m) return null;
    const h = String(parseInt(m[1], 10)).padStart(2, "0");
    return { date: "2026-06-21", start: \`\${h}:\${m[2]}\`, end: null, endDate: null };
  `,
  examples: ["10:00"],
};

describe("validateRuleBeforePersist", () => {
  beforeEach(() => {
    supabaseFromMock.mockReset();
  });

  it("a. REJECTS a rule that produces start='00:00' on every historical sample (P0c smoking-gun)", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00 AM",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "22 June 2026 11:00 AM",
        start_time: "2026-06-22T11:00:00+08:00",
        review_status: "confirmed",
      },
      {
        raw_date_text: "23 June 2026 09:00 AM",
        start_time: "2026-06-23T09:00:00+08:00",
        review_status: null,
      },
    ]);

    const ok = await validateRuleBeforePersist("nparks", midnightRule);
    expect(ok).toBe(false);
  });

  it("b. REJECTS a rule that disagrees with sample start_time by more than 30 minutes", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00 AM",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "22 June 2026 11:00 AM",
        start_time: "2026-06-22T11:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "23 June 2026 12:00 PM",
        start_time: "2026-06-23T12:00:00+08:00",
        review_status: null,
      },
    ]);

    // disagreeRule extracts "14:00" for everyone — samples are 10/11/12.
    // Difference is 2-4h, well outside the 30min tolerance.
    const ok = await validateRuleBeforePersist("nparks", disagreeRule);
    expect(ok).toBe(false);
  });

  it("c. REJECTS a rule that fails (regex doesn't match / extract returns null) on all samples", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00 AM",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "22 June 2026 11:00 AM",
        start_time: "2026-06-22T11:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "23 June 2026 09:00 AM",
        start_time: "2026-06-23T09:00:00+08:00",
        review_status: null,
      },
    ]);

    const ok = await validateRuleBeforePersist("nparks", throwingRule);
    expect(ok).toBe(false);
  });

  it("d. ACCEPTS a rule that round-trips cleanly on all 3 historical samples", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00 AM",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "22 June 2026 11:00 AM",
        start_time: "2026-06-22T11:00:00+08:00",
        review_status: "confirmed",
      },
      {
        raw_date_text: "23 June 2026 12:00 PM",
        start_time: "2026-06-23T12:00:00+08:00",
        review_status: "auto_resolved",
      },
    ]);

    const ok = await validateRuleBeforePersist("nparks", goodRule);
    expect(ok).toBe(true);
  });

  // BEHAVIOUR CHANGE (2026-08-10): conservative-accept no longer extends to a
  // rule that fails its own self-check. These two cases previously asserted
  // that a midnight-poisoned rule is PERSISTED when history is too thin to
  // convict it — i.e. any brand-new source could be poisoned on its first rule.
  // The self-check convicts it from its own example instead, so thin history is
  // no longer a loophole. Kept as explicit "now rejected" assertions rather than
  // deleted, per the MODIFY/REMOVE discipline in CLAUDE.md.
  it("conservative-accept NO LONGER covers a midnight rule with only 1 sample", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00 AM",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
    ]);

    const ok = await validateRuleBeforePersist("brand-new-source", midnightRule);
    expect(ok).toBe(false);
  });

  it("conservative-accept NO LONGER covers a midnight rule with ZERO samples", async () => {
    mockHistoricalSamples([]);

    const ok = await validateRuleBeforePersist("brand-new-source", midnightRule);
    expect(ok).toBe(false);
  });

  it("conservative-accept STILL applies to a healthy rule with zero samples", async () => {
    // The bootstrap path the two cases above were protecting is preserved — it
    // just requires the rule to parse its own example first.
    mockHistoricalSamples([]);

    const ok = await validateRuleBeforePersist("brand-new-source", goodRule);
    expect(ok).toBe(true);
  });

  it("requires at least 2 of 3 samples to round-trip — accepts a 2/3 success rate", async () => {
    // First sample's raw_date_text deliberately lacks a colon time so the
    // goodRule's regex fails on it. The other two samples succeed and
    // agree with their start_time within tolerance.
    mockHistoricalSamples([
      {
        raw_date_text: "all-day event",
        start_time: "2026-06-21T00:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "10:00 AM session",
        start_time: "2026-06-22T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "11:00 AM session",
        start_time: "2026-06-23T11:00:00+08:00",
        review_status: null,
      },
    ]);

    const ok = await validateRuleBeforePersist("nparks", goodRule);
    expect(ok).toBe(true);
  });

  // BEHAVIOUR CHANGE (2026-08-10): a low match RATE is no longer grounds for
  // rejection. Samples are drawn by recency, not by format, so a rule targeting
  // one format legitimately fails to match most of them — that is N/A, not
  // evidence of a defect. Requiring a 2-of-3 quorum made every narrow rule
  // unpersistable (7/7 rejected at 0/3 in production). Only a sample the rule
  // MATCHES and gets WRONG convicts it; see rule-validator-selfcheck.test.ts.
  it("NO LONGER rejects a healthy rule just because most samples don't match", async () => {
    // One sample carries a colon and round-trips; the other two don't match at
    // all. Previously 1/3 → rejected. The rule is healthy.
    mockHistoricalSamples([
      { raw_date_text: "all-day", start_time: "2026-06-21T00:00:00+08:00", review_status: null },
      {
        raw_date_text: "no time here",
        start_time: "2026-06-22T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "10:00 AM session",
        start_time: "2026-06-23T10:00:00+08:00",
        review_status: null,
      },
    ]);

    const ok = await validateRuleBeforePersist("nparks", goodRule);
    expect(ok).toBe(true);
  });
});
