/**
 * I8 revision — the validator must judge a rule on the format it was LEARNED
 * for, not on 3 arbitrary recent events of the same source.
 *
 * Why this changed (2026-08-10): `fetchHistoricalSamples` takes the newest 3
 * rows for the source regardless of date format, but a learned rule targets ONE
 * format — the text that just failed to parse. A narrow rule can't match
 * unrelated samples, `tryRules` returns null, and that scored identically to the
 * midnight-poisoning case I8 was built to catch. Production result: 7 of 7
 * learned rules rejected with `0/3`, every phase-2 call wasted, and since
 * nothing persists the same rules are re-learned and re-rejected every scrape.
 *
 * The 2026-06-21 roadmap (§I8) predicted "no behaviour change for healthy
 * rules"; these tests pin the cases that falsified it.
 *
 * New semantics:
 *   - SELF-CHECK is authoritative: the rule must parse its own `examples`.
 *     A rule that cannot parse the text it was learned from is always rejected.
 *   - Historical samples are a REGRESSION check only: a sample the rule does
 *     not match is N/A (not a failure). Only a sample it DOES match, but
 *     resolves to midnight or disagrees by >30min, convicts it — that is
 *     exactly the P0c signature and it stays fatal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { supabaseFromMock } = vi.hoisted(() => ({ supabaseFromMock: vi.fn() }));
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from: supabaseFromMock } }));

import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";

interface Sample {
  raw_date_text: string;
  start_time: string;
  review_status: string | null;
}

function mockHistoricalSamples(samples: Sample[]) {
  supabaseFromMock.mockImplementation(() => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: samples, error: null }),
  }));
}

/**
 * The real production shape: a narrow rule for one SISTIC format, whose
 * `examples` is the text that triggered learning. Mirrors the rejected
 * `sistic_dinner_cruise_recurring`.
 */
const narrowRule = {
  pattern_name: "sistic_dinner_cruise_recurring",
  regex_pattern: "Dinner Cruise .* (\\d{1,2}):(\\d{2})(am|pm)",
  extract_function: `
    const m = text.match(/Dinner Cruise .* (\\d{1,2}):(\\d{2})(am|pm)/i);
    if (!m) return null;
    let h = parseInt(m[1], 10);
    if (m[3].toLowerCase() === "pm" && h !== 12) h += 12;
    return { date: "2026-09-05", start: String(h).padStart(2, "0") + ":" + m[2], end: null, endDate: null };
  `,
  examples: ["Dinner Cruise departs 7:30pm"],
};

/** The P0c signature: matches the sample text, but yields midnight. */
const midnightOnMatchRule = {
  pattern_name: "poisoned_midnight",
  regex_pattern: "(\\d{1,2}):(\\d{2})",
  extract_function: `
    if (!/(\\d{1,2}):(\\d{2})/.test(text)) return null;
    return { date: "2026-06-21", start: "00:00", end: null, endDate: null };
  `,
  examples: ["21 June 2026 10:00 AM"],
};

/** Matches the sample text, but resolves hours off. */
const offByHoursRule = {
  pattern_name: "off_by_hours",
  regex_pattern: "(\\d{1,2}):(\\d{2})",
  extract_function: `
    if (!/(\\d{1,2}):(\\d{2})/.test(text)) return null;
    return { date: "2026-06-21", start: "14:00", end: null, endDate: null };
  `,
  examples: ["21 June 2026 14:00"],
};

/** Cannot even parse its own learned example — always fatal. */
const brokenRule = {
  pattern_name: "broken_no_match",
  regex_pattern: "never_matches_anything_xyz",
  extract_function: `return null;`,
  examples: ["21 June 2026 10:00 AM"],
};

beforeEach(() => supabaseFromMock.mockReset());

describe("validateRuleBeforePersist — self-check is authoritative", () => {
  it("ACCEPTS a narrow rule whose format is absent from historical samples", async () => {
    // The exact production failure: 3 recent SISTIC rows in an unrelated
    // format. Previously 0/3 → rejected. The rule is healthy.
    mockHistoricalSamples([
      {
        raw_date_text: "Sat, 25 Apr - Sat, 25 Apr 2026",
        start_time: "2026-04-25T20:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "Sat, 25 Apr - Sat, 25 Apr 2026",
        start_time: "2026-04-25T20:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "Sat, 25 Apr - Sat, 25 Apr 2026",
        start_time: "2026-04-25T20:00:00+08:00",
        review_status: null,
      },
    ]);

    expect(await validateRuleBeforePersist("sistic", narrowRule)).toBe(true);
  });

  it("REJECTS a rule that cannot parse its own learned example", async () => {
    mockHistoricalSamples([]);
    expect(await validateRuleBeforePersist("sistic", brokenRule)).toBe(false);
  });

  it("REJECTS a rule that cannot parse its own example even with healthy history", async () => {
    // No amount of unrelated history rescues a rule that fails self-check.
    mockHistoricalSamples([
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

    expect(await validateRuleBeforePersist("nparks", brokenRule)).toBe(false);
  });

  it("still REJECTS the P0c midnight signature on a sample it DOES match", async () => {
    // The regression check that must survive: rule matches, yields 00:00.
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
    ]);

    expect(await validateRuleBeforePersist("nparks", midnightOnMatchRule)).toBe(false);
  });

  it("still REJECTS a rule that matches history but disagrees by hours", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "21 June 2026 10:00",
        start_time: "2026-06-21T10:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "22 June 2026 11:00",
        start_time: "2026-06-22T11:00:00+08:00",
        review_status: null,
      },
    ]);

    expect(await validateRuleBeforePersist("nparks", offByHoursRule)).toBe(false);
  });

  it("a single matched-but-wrong sample convicts even when others are N/A", async () => {
    // Mixed history: 2 rows the narrow rule can't touch, 1 it matches and gets
    // wrong. The N/A rows must not dilute the conviction.
    mockHistoricalSamples([
      {
        raw_date_text: "all-day event",
        start_time: "2026-06-21T09:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "no time here",
        start_time: "2026-06-22T09:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "Dinner Cruise departs 7:30pm",
        start_time: "2026-06-23T09:00:00+08:00",
        review_status: null,
      },
    ]);

    // narrowRule extracts 19:30; the stored row says 09:00 → >30min apart.
    expect(await validateRuleBeforePersist("sistic", narrowRule)).toBe(false);
  });

  it("ACCEPTS when every historical sample is N/A and self-check passes", async () => {
    mockHistoricalSamples([
      {
        raw_date_text: "all-day event",
        start_time: "2026-06-21T09:00:00+08:00",
        review_status: null,
      },
      {
        raw_date_text: "no time here",
        start_time: "2026-06-22T09:00:00+08:00",
        review_status: null,
      },
    ]);

    expect(await validateRuleBeforePersist("sistic", narrowRule)).toBe(true);
  });

  it("ACCEPTS a rule with no examples when history convicts nothing", async () => {
    // Self-check can only run when an example exists; absent one, fall back to
    // the regression check alone rather than blocking learning outright.
    mockHistoricalSamples([]);

    const noExamples = { ...narrowRule, examples: [] };
    expect(await validateRuleBeforePersist("sistic", noExamples)).toBe(true);
  });
});
