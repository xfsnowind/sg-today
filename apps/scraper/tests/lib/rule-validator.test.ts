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
 * on 2026-08-10 — see the BEHAVIOUR CHANGE comments below and the rationale at
 * "self-check is authoritative". Conservative-accept still bootstraps a new
 * source, but only for a rule that passes its own self-check.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { drainStructureWarnings } from "../../src/lib/health/structure-warnings.js";
import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";

interface HistoricalSample {
  raw_date_text: string;
  start_time: string;
  review_status: string | null;
}

/** The rows stored for each source that these tests name, the first one the newest. */
function mockHistoricalSamples(samples: HistoricalSample[]) {
  const sources = ["nparks", "sistic", "brand-new-source"];
  db.reset({
    events: sources.flatMap((source) =>
      samples.map((sample, i) => ({
        id: `${source}-${i}`,
        source,
        created_at: new Date(Date.UTC(2026, 5, 30, 0, -i)).toISOString(),
        ...sample,
      })),
    ),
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
  beforeEach(() => db.reset());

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
  // MATCHES and gets WRONG convicts it; see "self-check is authoritative".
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
describe("validateRuleBeforePersist — self-check is authoritative", () => {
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

  beforeEach(() => db.reset());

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

/**
 * The self-check must not require a TIME from an example that contains none.
 *
 * Bug in the 2026-08-10 self-check (my own): it accepted only when the rule
 * returned a non-midnight `start`. But plenty of real formats are date-only —
 * SISTIC's `raw_date_text` is "Sat, 29 Aug - Sun, 30 Aug 2026", with no clock
 * time anywhere. A correct date-range rule returns `start: null` there, so the
 * check rejected exactly the rules it was supposed to let through: the
 * production run logged `day_name_date_range` and `weekday_date_range` both
 * "failed self-check", and only 1 of 5 learn attempts persisted.
 *
 * The `00:00` guard exists to catch the P0c poisoning signature — a rule that
 * invents midnight for text that HAS a real time. That test is only meaningful
 * when the example actually carries a time, so it is now conditional on the
 * input containing one.
 *
 * Distinctions the self-check must preserve:
 *   - extracted nothing at all           -> broken, reject
 *   - date but no time, input has NO time -> correct, accept
 *   - date but 00:00, input HAS a time    -> P0c signature, reject
 */
describe("self-check tolerates date-only formats", () => {
  const MONTHS = `{jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12"}`;

  /** The real SISTIC shape: a date range with no time component at all. */
  const dateOnlyRangeRule = {
    pattern_name: "day_name_date_range",
    regex_pattern:
      "\\w{3},\\s*(\\d{1,2})\\s+(\\w{3})\\s*-\\s*\\w{3},\\s*(\\d{1,2})\\s+(\\w{3})\\s+(\\d{4})",
    extract_function: `
      const M=${MONTHS};
      const m=text.match(/\\w{3},\\s*(\\d{1,2})\\s+(\\w{3})\\s*-\\s*\\w{3},\\s*(\\d{1,2})\\s+(\\w{3})\\s+(\\d{4})/);
      if(!m) return null;
      const y=m[5], sM=M[m[2].toLowerCase()], eM=M[m[4].toLowerCase()];
      if(!sM||!eM) return null;
      return { date:y+"-"+sM+"-"+String(m[1]).padStart(2,"0"),
               endDate:y+"-"+eM+"-"+String(m[3]).padStart(2,"0"), start:null, end:null };
    `,
    examples: ["Sat, 29 Aug - Sun, 30 Aug 2026"],
  };

  /** Input HAS a time, but the rule invents midnight — the P0c signature. */
  const midnightDespiteTimeRule = {
    pattern_name: "poisoned_midnight",
    regex_pattern: "(\\d{1,2}):(\\d{2})",
    extract_function: `
      if(!/(\\d{1,2}):(\\d{2})/.test(text)) return null;
      return { date:"2026-06-21", start:"00:00", end:null, endDate:null };
    `,
    examples: ["21 June 2026 10:00 AM"],
  };

  beforeEach(() => db.reset());

  it("ACCEPTS a date-range rule whose example carries no time", async () => {
    // The exact production rejection this fixes.
    expect(await validateRuleBeforePersist("sistic", dateOnlyRangeRule)).toBe(true);
  });

  it("still REJECTS midnight when the example DOES carry a time (P0c)", async () => {
    expect(await validateRuleBeforePersist("nparks", midnightDespiteTimeRule)).toBe(false);
  });

  it("ACCEPTS a date-only rule that legitimately returns start=null for 24h formats", async () => {
    // A 24-hour clock example: the guard must key on there being a time, not on
    // the am/pm marker.
    const rule = {
      ...dateOnlyRangeRule,
      pattern_name: "range_24h_context",
      examples: ["Mon, 31 Aug - Tue, 01 Sep 2026"],
    };
    expect(await validateRuleBeforePersist("sistic", rule)).toBe(true);
  });

  it("REJECTS a rule that returns neither date nor time", async () => {
    // Matches, but yields an empty result — no usable output at all.
    const emptyRule = {
      pattern_name: "empty_result",
      regex_pattern: "Aug",
      extract_function: `
        if(!/Aug/.test(text)) return null;
        return { date:null, start:null, end:null, endDate:null };
      `,
      examples: ["Sat, 29 Aug - Sun, 30 Aug 2026"],
    };
    expect(await validateRuleBeforePersist("sistic", emptyRule)).toBe(false);
  });
});

/**
 * #735: the read asked for `review_status in (null, …)`, which in SQL never matches a
 * NULL. Most rows have one, so most sources had no history to check a rule against.
 * The builder mock of this file did not apply the filter, and every test passed.
 */
describe("which stored rows can refuse a rule", () => {
  const rule = (regex: string, body: string, example: string): SaveRuleInput => ({
    pattern_name: "learned",
    regex_pattern: regex,
    extract_function: `const m = text.match(/${regex}/); if (!m) return null; ${body}`,
    examples: [example],
  });
  /** Reads "7.30pm" as 07:30. */
  const forgetsPm = rule(
    String.raw`(\d{1,2}) Mar 2027 (\d{1,2})\.(\d{2})pm`,
    `return { date: "2027-03-" + m[1].padStart(2, "0"), start: m[2].padStart(2, "0") + ":" + m[3] };`,
    "6 Mar 2027 7.30pm",
  );
  /** As PostgREST returns a row: its start in UTC. */
  const stored = (
    raw_date_text: string,
    start_time: string,
    review_status: string | null = "confirmed",
  ) => mockHistoricalSamples([{ raw_date_text, start_time, review_status }]);

  it.each([
    [null, false],
    ["confirmed", false],
    ["auto_resolved", false],
    // Its own start may be the wrong one.
    ["needs_review", true],
  ])("a row with review_status %s", async (status, kept) => {
    stored("5 Mar 2027 7.30pm", "2027-03-05T11:30:00+00:00", status);
    expect(await validateRuleBeforePersist("sistic", forgetsPm)).toBe(kept);
  });

  // The UTC day of a start before 08:00 is the day before, so this was 24 hours off.
  it("keeps a correct rule for an event that starts before 8am", async () => {
    stored("Sat, 16 Jan 2027 07:00AM - 09:00AM", "2027-01-15T23:00:00+00:00");
    const correct = rule(
      String.raw`(\d{2}) Jan 2027 (\d{2}:\d{2})AM`,
      `return { date: "2027-01-" + m[1], start: m[2] };`,
      "Sat, 23 Jan 2027 07:00AM - 09:00AM",
    );
    expect(await validateRuleBeforePersist("nparks", correct)).toBe(true);
  });

  // gbtb stored the day alone, so the row does not say when the event starts.
  it("does not hold a row stored at SGT midnight against a rule that reads the hour", async () => {
    stored(
      "Thu, 11 Dec 2025 - Sun, 31 May 2026  10.00am - 9.00pm  Floral Fantasy",
      "2025-12-10T16:00:00+00:00",
    );
    const correct = rule(
      String.raw`(\d{1,2}) (Dec) (\d{4}) - .*?(\d{1,2})\.(\d{2})am`,
      `return { date: m[3] + "-12-" + m[1], start: m[4] + ":" + m[5] };`,
      "Sat, 13 Dec 2025 - Sun, 3 May 2026  10.00am - 9.00pm  Cloud Forest",
    );
    expect(await validateRuleBeforePersist("nparks", correct)).toBe(true);
  });

  // natgallery writes a day without an hour as 00:00:00 or 00:00:01.
  it.each(["2025-03-22T16:00:00+00:00", "2025-03-22T16:00:01+00:00"])(
    "keeps a rule that reads the midnight a text states, stored as %s",
    async (start) => {
      stored("2025-03-23T00:00:01.000+08:00", start);
      const correct = rule(
        String.raw`^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):`,
        `return { date: m[1], start: m[2] };`,
        "2025-11-01T11:00:00.000+08:00",
      );
      expect(await validateRuleBeforePersist("nparks", correct)).toBe(true);
    },
  );

  // The hour of such a row comes from the event's page, so its text has none to compare.
  it("does not hold a row against a rule that reads days without an hour", async () => {
    stored("Sat, 25 Apr - Sun, 26 Apr 2026", "2026-04-25T11:30:00+00:00");
    const daysOnly = rule(
      String.raw`(\d{1,2}) Apr - .*?(\d{4})`,
      `return { date: m[2] + "-04-" + m[1] };`,
      "Sat, 18 Apr - Sun, 19 Apr 2026",
    );
    expect(await validateRuleBeforePersist("sistic", daysOnly)).toBe(true);
  });

  it.each([
    ["30 minutes", "2027-03-05T11:00:00+00:00", true],
    ["31 minutes", "2027-03-05T10:59:00+00:00", false],
  ])("a row stored %s before the hour the rule reads", async (_, start, kept) => {
    stored("5 Mar 2027 7.30pm", start);
    const correct = rule(
      String.raw`(\d{1,2}) Mar 2027 (\d{1,2})\.(\d{2})pm`,
      `return { date: "2027-03-" + m[1].padStart(2, "0"), start: (Number(m[2]) + 12) + ":" + m[3] };`,
      "6 Mar 2027 7.30pm",
    );
    expect(await validateRuleBeforePersist("sistic", correct)).toBe(kept);
  });

  /** An event of March 2027, 7.30 pm by its text. `hour` is the UTC hour stored for its start. */
  const march = (id: string, source: string, created_at: string, hour: number) => ({
    id,
    source,
    created_at,
    raw_date_text: "5 Mar 2027 7.30pm",
    start_time: `2027-03-05T${hour}:30:00+00:00`,
    review_status: null,
  });
  /** Stored at 19:30 SGT, which `forgetsPm` reads as 07:30, and at 07:30 of the next day, which it reads right. */
  const refuses = (id: string, source: string, created_at: string) =>
    march(id, source, created_at, 11);
  const agrees = (id: string, source: string, created_at: string) =>
    march(id, source, created_at, 23);
  const NEWER = "2026-06-30T00:00:00+00:00";
  const OLDER = "2026-06-29T00:00:00+00:00";
  const ids = Array.from({ length: 25 }, (_, i) => `b${String(i).padStart(2, "0")}`);

  it.each([
    ["the newest row of the source", [refuses("a", "nparks", NEWER)], OLDER, false],
    ["a row older than the newest 25", [refuses("a", "nparks", OLDER)], NEWER, true],
    ["a row of another source", [refuses("a", "gbtb", NEWER)], OLDER, true],
    // One upsert gives all its rows the same created_at.
    ["the 26th by id of rows written together", [refuses("c", "nparks", NEWER)], NEWER, true],
  ])("%s", async (_, first, created, kept) => {
    db.reset({ events: [...first, ...ids.map((id) => agrees(id, "nparks", created))] });
    expect(await validateRuleBeforePersist("nparks", forgetsPm)).toBe(kept);
  });

  it("names a check that could not read the stored rows in the digest, and keeps the rule", async () => {
    stored("5 Mar 2027 7.30pm", "2027-03-05T11:30:00+00:00");
    db.fault = () => ({
      error: { message: "canceling statement due to statement timeout", code: "57014" },
    });
    expect(await validateRuleBeforePersist("sistic", forgetsPm)).toBe(true);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sistic",
        kind: "database",
        detail: expect.stringContaining("learned"),
        sample: "canceling statement due to statement timeout",
      }),
    ]);
  });
});
