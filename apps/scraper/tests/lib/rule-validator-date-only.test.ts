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
import { describe, it, expect, vi, beforeEach } from "vitest";

const { supabaseFromMock } = vi.hoisted(() => ({ supabaseFromMock: vi.fn() }));
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from: supabaseFromMock } }));

import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";

function noHistory() {
  supabaseFromMock.mockImplementation(() => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [], error: null }),
  }));
}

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

/** Extracts nothing from its own example — genuinely broken. */
const brokenRule = {
  pattern_name: "broken",
  regex_pattern: "never_matches_xyz",
  extract_function: `return null;`,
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

beforeEach(() => {
  supabaseFromMock.mockReset();
  noHistory();
});

describe("self-check tolerates date-only formats", () => {
  it("ACCEPTS a date-range rule whose example carries no time", async () => {
    // The exact production rejection this fixes.
    expect(await validateRuleBeforePersist("sistic", dateOnlyRangeRule)).toBe(true);
  });

  it("still REJECTS a rule that extracts nothing from its own example", async () => {
    expect(await validateRuleBeforePersist("sistic", brokenRule)).toBe(false);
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
