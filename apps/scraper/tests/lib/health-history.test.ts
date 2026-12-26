import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import {
  cleanupFailureSignal,
  clearedSignals,
  computeSignalHistory,
  fetchFailureSignal,
  HISTORY_SCAN_DAYS,
  RECURRENCE_WINDOW_DAYS,
  loadHealthHistory,
  ruleFailureSignal,
  saveHealthSnapshot,
  structureWarningSignal,
  trackHealthHistory,
  type HealthSignal,
  type HealthSnapshot,
} from "../../src/lib/health/health-history.js";
import {
  drainFetchFailures,
  MAX_LISTED_URLS,
  recordSweepFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import type { StructureWarning } from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

/** 03:05 SGT on 2026-12-08 — the daily run's wall clock. */
const NOW = "2026-12-07T19:05:00.000Z";

const ESPLANADE_404 = {
  source: "esplanade",
  status: 404,
  count: 3,
  url: "https://e/a",
  urls: ["https://e/a", "https://e/b", "https://e/c"],
  allUrls: ["https://e/a", "https://e/b", "https://e/c"],
  urlCount: 3,
};

const LUMA_TECH = {
  source: "luma",
  selector: "__NEXT_DATA__ pageProps.initialEvents",
  detail: "listing truncated: tech category page holds only its first 25 events",
  url: "https://luma.com/discover/singapore/tech",
  truncation: "upstream" as const,
};

function snap(createdAt: string, signals: HealthSignal[]): HealthSnapshot {
  return { createdAt, signals };
}

/** A daily run at 03:05 SGT, `daysAgo` days before NOW. */
function runDaysAgo(daysAgo: number, signals: HealthSignal[]): HealthSnapshot {
  const t = new Date(Date.parse(NOW) - daysAgo * 86_400_000).toISOString();
  return snap(t, signals);
}

describe("signal identity", () => {
  it("keys a fetch failure by source, status and error, and labels it like the digest", () => {
    const s = fetchFailureSignal(ESPLANADE_404);
    expect(s.source).toBe("esplanade");
    expect(s.label).toBe("esplanade: HTTP 404");
    expect(s.urls).toEqual(["https://e/a", "https://e/b", "https://e/c"]);
    expect(fetchFailureSignal({ source: "esplanade", status: 403 }).key).not.toBe(s.key);
  });

  it("labels a network failure by its error", () => {
    const s = fetchFailureSignal({ source: "nlb", error: "timeout" });
    expect(s.label).toBe("nlb: timeout");
  });

  it("falls back to the listed urls when allUrls is absent", () => {
    const s = fetchFailureSignal({ source: "x", status: 404, urls: ["u1", "u2"] });
    expect(s.urls).toEqual(["u1", "u2"]);
    expect(fetchFailureSignal({ source: "x", status: 404, url: "u0" }).urls).toEqual(["u0"]);
  });

  // sportshub's "102 event pages to read" names a count that moves every day;
  // keyed on the raw text, a 30-day warning would read NEW every morning.
  it("folds digits out of the key so a moving count stays one signal", () => {
    const a = structureWarningSignal({
      source: "sportshub",
      selector: "event detail pages (MAX_DETAIL_FETCHES)",
      detail: "102 event pages to read but the fetch budget is 100 — 2 not read this run",
      truncation: "budget",
    });
    const b = structureWarningSignal({
      source: "sportshub",
      selector: "event detail pages (MAX_DETAIL_FETCHES)",
      detail: "105 event pages to read but the fetch budget is 100 — 5 not read this run",
      truncation: "budget",
    });
    expect(a.key).toBe(b.key);
    expect(a.label).toBe(
      "sportshub: 102 event pages to read but the fetch budget is 100 — 2 not read this run",
    );
  });

  it("keeps a truncation apart from a parser break with the same text", () => {
    const { truncation: _t, ...asBreak } = LUMA_TECH;
    expect(structureWarningSignal(LUMA_TECH).key).not.toBe(structureWarningSignal(asBreak).key);
  });

  it("keeps luma's category pages apart: the slug is in the detail", () => {
    const ai = { ...LUMA_TECH, detail: LUMA_TECH.detail.replace("tech", "ai") };
    expect(structureWarningSignal(LUMA_TECH).key).not.toBe(structureWarningSignal(ai).key);
  });

  // #237 review: a database failure got its own digest wording; its key did
  // not change, so a sweep failing since before then keeps its day count.
  it("keys a database failure as the parser break it was filed as before", () => {
    const sweep = {
      source: "sentosa",
      selector: "stale-row sweep",
      detail: "stale-row sweep UPDATE failed — ended rows this listing no longer names stay active",
    };
    const asDatabase: StructureWarning = { ...sweep, kind: "database" };
    expect(structureWarningSignal(asDatabase).key).toBe(
      "structure|sentosa|break|stale-row sweep|" +
        "stale-row sweep UPDATE failed — ended rows this listing no longer names stay active",
    );
  });

  it("never shares a key between a fetch failure and a structure warning", () => {
    const f = fetchFailureSignal({ source: "luma", error: "x" });
    const w = structureWarningSignal({ source: "luma", selector: "x", detail: "x" });
    expect(f.key).not.toBe(w.key);
  });

  // #91: a learned date rule that throws is the rule to fix, whatever it threw.
  it("keys a learned rule that threw by source and rule, and labels it like the digest", () => {
    const s = ruleFailureSignal({
      kind: "date",
      source: "esplanade",
      patternName: "esplanade_mdy",
    });
    expect(s).toEqual({
      key: "rule|esplanade|esplanade_mdy",
      label: 'esplanade: learned date rule "esplanade_mdy" threw',
      source: "esplanade",
    });
  });

  // #130: price_patterns and date_format_rules are separate tables, so one
  // name can be both. The date key keeps its #91 shape, so its history carries.
  it("keys a learned price rule apart from a date rule of the same name", () => {
    const price = ruleFailureSignal({ kind: "price", source: "visitsg", patternName: "tiered" });
    const date = ruleFailureSignal({ kind: "date", source: "visitsg", patternName: "tiered" });
    expect(price).toEqual({
      key: "price-rule|visitsg|tiered",
      label: 'visitsg: learned price rule "tiered" threw',
      source: "visitsg",
    });
    expect(date.key).toBe("rule|visitsg|tiered");
  });

  it("keeps two rules apart when their names differ only in digits", () => {
    // Rule names are identities, not counts: folding them would make a fix to
    // one rule read as still broken while its sibling throws.
    const a = ruleFailureSignal({ kind: "date", source: "esplanade", patternName: "esplanade_v1" });
    const b = ruleFailureSignal({ kind: "date", source: "esplanade", patternName: "esplanade_v2" });
    expect(a.key).not.toBe(b.key);
  });
});

describe("computeSignalHistory", () => {
  const today = fetchFailureSignal(ESPLANADE_404);

  it("counts consecutive SGT days the signal was reported, today included", () => {
    const history = computeSignalHistory(
      [today],
      [runDaysAgo(3, []), runDaysAgo(2, [today]), runDaysAgo(1, [today])],
      NOW,
    );
    expect(history.get(today.key)).toMatchObject({ days: 3, atLeast: false, isNew: false });
  });

  it("marks a signal the previous run did not report as new", () => {
    const history = computeSignalHistory([today], [runDaysAgo(1, [])], NOW);
    expect(history.get(today.key)).toMatchObject({ days: 1, isNew: true });
  });

  // Same rule as zero-streaks: a day the cron never fired (2026-12-08 itself)
  // is not evidence the warning cleared, so it neither counts nor breaks.
  it("skips a day with no run rather than breaking the streak", () => {
    const history = computeSignalHistory([today], [runDaysAgo(3, []), runDaysAgo(2, [today])], NOW);
    expect(history.get(today.key)).toMatchObject({ days: 2, atLeast: false, isNew: false });
  });

  it("says 'at least' when the streak runs back past the oldest stored run", () => {
    const history = computeSignalHistory(
      [today],
      [runDaysAgo(2, [today]), runDaysAgo(1, [today])],
      NOW,
    );
    expect(history.get(today.key)).toMatchObject({ days: 3, atLeast: true });
  });

  it("counts a day once however many runs it had", () => {
    const history = computeSignalHistory(
      [today],
      [
        runDaysAgo(2, []),
        runDaysAgo(1, [today]),
        snap("2026-12-07T01:00:00.000Z", [today]), // 2026-12-07 09:00 SGT, a re-run
      ],
      NOW,
    );
    expect(history.get(today.key)).toMatchObject({ days: 2, atLeast: false });
  });

  it("compares with the latest run, so a re-run today is not 'new'", () => {
    const earlierToday = snap("2026-12-07T17:30:00.000Z", [today]); // 01:30 SGT 12-08
    const history = computeSignalHistory([today], [runDaysAgo(1, []), earlierToday], NOW);
    expect(history.get(today.key)).toMatchObject({ days: 1, isNew: false, atLeast: false });
  });

  it("reads days on the Singapore calendar, not UTC", () => {
    // 15:30Z on 12-07 is 23:30 SGT on 12-07: YESTERDAY in Singapore, though
    // the same UTC day as NOW. Read in UTC it would fold into today and the
    // streak would read 1.
    const lateYesterday = snap("2026-12-07T15:30:00.000Z", [today]);
    const history = computeSignalHistory([today], [runDaysAgo(2, []), lateYesterday], NOW);
    expect(history.get(today.key)?.days).toBe(2);
  });

  it("reports which urls are new and how many went away since the previous run", () => {
    const prev = { ...today, urls: ["https://e/a", "https://e/x", "https://e/y"] };
    const now = { ...today, urls: ["https://e/a", "https://e/b", "https://e/c"] };
    const history = computeSignalHistory([now], [runDaysAgo(1, [prev])], NOW);
    expect(history.get(today.key)).toMatchObject({
      newUrls: ["https://e/b", "https://e/c"],
      newUrlCount: 2,
      goneUrlCount: 2,
    });
  });

  it("reports an unchanged url set as zero new and zero gone", () => {
    const history = computeSignalHistory([today], [runDaysAgo(1, [today])], NOW);
    expect(history.get(today.key)).toMatchObject({ newUrls: [], newUrlCount: 0, goneUrlCount: 0 });
  });

  it("lists at most MAX_LISTED_URLS new urls but counts them all", () => {
    const many = { ...today, urls: Array.from({ length: 9 }, (_, i) => `https://e/n${i}`) };
    const history = computeSignalHistory([many], [runDaysAgo(1, [today])], NOW);
    expect(history.get(today.key)?.newUrls).toHaveLength(MAX_LISTED_URLS);
    expect(history.get(today.key)?.newUrlCount).toBe(9);
  });

  it("carries no url diff for a signal without urls", () => {
    const w = structureWarningSignal(LUMA_TECH);
    const history = computeSignalHistory([w], [runDaysAgo(1, [w])], NOW);
    expect(history.get(w.key)?.newUrlCount).toBeUndefined();
    expect(history.get(w.key)?.goneUrlCount).toBeUndefined();
  });

  it("returns nothing when there is no earlier run to compare with", () => {
    expect(computeSignalHistory([today], [], NOW).size).toBe(0);
  });

  it("ignores stored runs from after `now` (clock skew, a test fixture)", () => {
    const future = snap("2026-12-09T19:05:00.000Z", []);
    const history = computeSignalHistory([today], [runDaysAgo(1, [today]), future], NOW);
    expect(history.get(today.key)?.isNew).toBe(false);
  });
});

// 2026-12-16: onepa's token endpoint 403'd on 12-13 and again on 12-16 (SGT),
// with two clean runs between. "New" compares with the previous run only, so
// the 12-16 digest called the second one "NEW since the last run": an
// intermittent block reads as a first sighting every time it comes back (18 of
// onepa's 155 runs since August were zeros). The streak cannot see past the
// gap; this does.
describe("computeSignalHistory recurrence", () => {
  const onepa = fetchFailureSignal({
    source: "onepa",
    status: 403,
    url: "https://www.onepa.gov.sg/-api/auth/user/anonymous-token",
  });

  it("names the earlier days a 'new' signal was reported on before a clear run", () => {
    const history = computeSignalHistory(
      [onepa],
      [runDaysAgo(3, [onepa]), runDaysAgo(2, []), runDaysAgo(1, [])],
      NOW,
    );
    expect(history.get(onepa.key)).toMatchObject({
      days: 1,
      isNew: true,
      recurrence: { earlierDays: 1, lastDay: "2026-12-05", windowDays: 4 },
    });
  });

  it("carries no recurrence for a signal never reported before", () => {
    const history = computeSignalHistory(
      [onepa],
      [runDaysAgo(3, []), runDaysAgo(2, []), runDaysAgo(1, [])],
      NOW,
    );
    expect(history.get(onepa.key)?.recurrence).toBeUndefined();
  });

  it("counts only days before the current streak, once each", () => {
    const history = computeSignalHistory(
      [onepa],
      [
        runDaysAgo(6, [onepa]),
        runDaysAgo(5, [onepa]),
        snap("2026-12-03T01:00:00.000Z", [onepa]), // 09:00 SGT 12-03, a re-run of 5-days-ago
        runDaysAgo(4, []),
        runDaysAgo(3, [onepa]),
        runDaysAgo(2, []),
        runDaysAgo(1, [onepa]),
      ],
      NOW,
    );
    expect(history.get(onepa.key)).toMatchObject({
      days: 2,
      isNew: false,
      recurrence: { earlierDays: 3, lastDay: "2026-12-05", windowDays: 7 },
    });
  });

  it("carries no recurrence when the streak reaches the oldest stored run", () => {
    const history = computeSignalHistory(
      [onepa],
      [runDaysAgo(2, [onepa]), runDaysAgo(1, [onepa])],
      NOW,
    );
    expect(history.get(onepa.key)?.recurrence).toBeUndefined();
  });

  it(`ignores sightings older than RECURRENCE_WINDOW_DAYS and caps the window there`, () => {
    const stale = computeSignalHistory(
      [onepa],
      [runDaysAgo(RECURRENCE_WINDOW_DAYS, [onepa]), runDaysAgo(1, [])],
      NOW,
    );
    expect(stale.get(onepa.key)?.recurrence).toBeUndefined();

    const capped = computeSignalHistory(
      [onepa],
      [runDaysAgo(40, []), runDaysAgo(10, [onepa]), runDaysAgo(1, [])],
      NOW,
    );
    expect(capped.get(onepa.key)?.recurrence).toEqual({
      earlierDays: 1,
      lastDay: "2026-11-28",
      windowDays: RECURRENCE_WINDOW_DAYS,
    });
  });

  it("keeps the window inside the stored history it reads", () => {
    expect(RECURRENCE_WINDOW_DAYS).toBeLessThanOrEqual(HISTORY_SCAN_DAYS);
  });
});

describe("clearedSignals", () => {
  const esp = fetchFailureSignal(ESPLANADE_404);
  const luma = structureWarningSignal(LUMA_TECH);

  it("names what the previous run reported and this run did not", () => {
    expect(clearedSignals([luma], [runDaysAgo(1, [esp, luma])], [])).toEqual([
      "esplanade: HTTP 404",
    ]);
  });

  it("names nothing when the previous run reported the same signals", () => {
    expect(clearedSignals([esp, luma], [runDaysAgo(1, [esp, luma])], [])).toEqual([]);
  });

  // A source that threw reported nothing, so its warnings did not clear: the
  // FAILED line already speaks for it.
  it("does not call a failed source's signals cleared", () => {
    expect(clearedSignals([luma], [runDaysAgo(1, [esp, luma])], ["esplanade"])).toEqual([]);
  });

  // Two warnings whose text differs only in its digits fold to one key.
  it("names a folded signal once", () => {
    const a = structureWarningSignal({ source: "s", selector: "x", detail: "cap (37)" });
    const b = structureWarningSignal({ source: "s", selector: "x", detail: "cap (41)" });
    expect(clearedSignals([], [runDaysAgo(1, [a, b])], [])).toEqual(["s: cap (37)"]);
  });

  it("names nothing without a previous run", () => {
    expect(clearedSignals([], [], [])).toEqual([]);
  });
});

describe("trackHealthHistory", () => {
  it("annotates each warning, saves this run, and reads before it saves", async () => {
    const order: string[] = [];
    const esp = fetchFailureSignal(ESPLANADE_404);
    const load = vi.fn(async () => {
      order.push("load");
      return { snapshots: [runDaysAgo(1, [esp])] };
    });
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => {
      order.push("save");
      return null;
    });
    const out = await trackHealthHistory(
      {
        fetchFailures: [ESPLANADE_404],
        structureWarnings: [LUMA_TECH],
        failedSources: [],
        now: NOW,
      },
      { load, save },
    );
    expect(order).toEqual(["load", "save"]);
    expect(out.fetchFailures[0].history).toMatchObject({ days: 2, isNew: false });
    expect(out.structureWarnings[0].history).toMatchObject({ days: 1, isNew: true });
    expect(out.warningHistory).toEqual({ firstRun: false, cleared: [] });
    const [savedSignals, savedAt] = save.mock.calls[0];
    expect(savedAt).toBe(NOW);
    expect(savedSignals.map((s) => s.label)).toEqual([
      "esplanade: HTTP 404",
      `luma: ${LUMA_TECH.detail}`,
    ]);
    // The diff needs the whole set, not the listed few.
    expect(savedSignals[0].urls).toEqual(ESPLANADE_404.allUrls);
  });

  it("says the history starts with this run when nothing is stored yet", async () => {
    const out = await trackHealthHistory(
      { fetchFailures: [ESPLANADE_404], structureWarnings: [], failedSources: [], now: NOW },
      { load: async () => ({ snapshots: [] }), save: async () => null },
    );
    expect(out.warningHistory.firstRun).toBe(true);
    expect(out.fetchFailures[0].history).toBeUndefined();
  });

  it("reports a failed read and still saves this run", async () => {
    const save = vi.fn(async () => null);
    const out = await trackHealthHistory(
      { fetchFailures: [ESPLANADE_404], structureWarnings: [], failedSources: [], now: NOW },
      { load: async () => ({ error: 'relation "scrape_health_snapshots" does not exist' }), save },
    );
    expect(out.warningHistory.readError).toContain("scrape_health_snapshots");
    expect(out.warningHistory.firstRun).toBe(false);
    expect(out.fetchFailures[0].history).toBeUndefined();
    expect(save).toHaveBeenCalledOnce();
  });

  it("reports a failed save", async () => {
    const out = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [], failedSources: [], now: NOW },
      { load: async () => ({ snapshots: [] }), save: async () => "permission denied" },
    );
    expect(out.warningHistory.saveError).toBe("permission denied");
  });

  it("never throws: a digest must not fail to send because history broke", async () => {
    const out = await trackHealthHistory(
      { fetchFailures: [ESPLANADE_404], structureWarnings: [], failedSources: [], now: NOW },
      {
        load: async () => {
          throw new Error("boom");
        },
        save: async () => {
          throw new Error("bang");
        },
      },
    );
    expect(out.warningHistory.readError).toContain("boom");
    expect(out.warningHistory.saveError).toContain("bang");
    expect(out.fetchFailures).toHaveLength(1);
  });

  it("names cleared signals, leaving out sources that failed this run", async () => {
    const esp = fetchFailureSignal(ESPLANADE_404);
    const nlb = fetchFailureSignal({ source: "nlb", error: "timeout" });
    const out = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [], failedSources: ["nlb"], now: NOW },
      { load: async () => ({ snapshots: [runDaysAgo(1, [esp, nlb])] }), save: async () => null },
    );
    expect(out.warningHistory.cleared).toEqual(["esplanade: HTTP 404"]);
  });

  // #91: a learned rule that throws needs a duration like every other warning.
  it("tracks learned rules that threw: days running, saved, and cleared once fixed", async () => {
    const broken = {
      kind: "date" as const,
      source: "esplanade",
      patternName: "esplanade_mdy",
      error: "E",
      count: 2,
    };
    const fixed = ruleFailureSignal({
      kind: "date",
      source: "esplanade",
      patternName: "esplanade_dmy",
    });
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const out = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        ruleFailures: [broken],
        failedSources: [],
        now: NOW,
      },
      {
        load: async () => ({
          snapshots: [
            runDaysAgo(2, [ruleFailureSignal(broken), fixed]),
            runDaysAgo(1, [ruleFailureSignal(broken), fixed]),
          ],
        }),
        save,
      },
    );
    expect(out.ruleFailures).toEqual([
      { ...broken, history: expect.objectContaining({ days: 3, isNew: false }) },
    ]);
    expect(out.warningHistory.cleared).toEqual([
      'esplanade: learned date rule "esplanade_dmy" threw',
    ]);
    expect(save.mock.calls[0][0].map((s) => s.key)).toEqual(["rule|esplanade|esplanade_mdy"]);
  });

  // #134: a failed date_format_rules read needs a duration too: a blip and a
  // read that fails every day (a broken grant, say) must not read the same.
  it("tracks a source whose learned rules could not be read: saved, then days running", async () => {
    const unread = { kind: "date" as const, source: "luma", error: "upstream timeout", count: 3 };
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const first = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        ruleReadFailures: [unread],
        failedSources: [],
        now: NOW,
      },
      { load: async () => ({ snapshots: [] }), save },
    );
    expect(first.ruleReadFailures).toEqual([unread]);
    const saved = save.mock.calls[0][0];
    expect(saved).toHaveLength(1);

    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const next = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        ruleReadFailures: [unread],
        failedSources: [],
        now: tomorrow,
      },
      { load: async () => ({ snapshots: [snap(NOW, saved)] }), save },
    );
    expect(next.ruleReadFailures[0].history).toMatchObject({ days: 2, isNew: false });
  });

  // #243: price_patterns is a separate table, so a source's failed price read
  // must not extend, or be cleared by, its date read's streak.
  it("tracks a failed price read apart from the same source's date read", async () => {
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const dateRead = { kind: "date" as const, source: "visitsg", error: "timeout", count: 1 };
    const priceRead = { kind: "price" as const, source: "visitsg", error: "timeout", count: 1 };
    await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        ruleReadFailures: [dateRead],
        failedSources: [],
        now: NOW,
      },
      { load: async () => ({ snapshots: [] }), save },
    );
    const yesterday = save.mock.calls[0][0];

    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const next = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        ruleReadFailures: [priceRead],
        failedSources: [],
        now: tomorrow,
      },
      { load: async () => ({ snapshots: [snap(NOW, yesterday)] }), save },
    );
    expect(next.ruleReadFailures[0].history).toMatchObject({ days: 1, isNew: true });
    expect(next.warningHistory.cleared).toEqual(["visitsg: learned date rules could not be read"]);
  });

  // #238: a scraper_runs read that fails every day (a statement timeout as the
  // table grows) must not read like a one-off. Its duration comes from
  // scrape_health_snapshots, a different table, so it survives that failure.
  it("tracks a failed scraper_runs read: saved, then days running, then cleared", async () => {
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const first = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        zeroStreaksReadError: "statement timeout",
        failedSources: [],
        now: NOW,
      },
      { load: async () => ({ snapshots: [] }), save },
    );
    expect(first.zeroStreaksReadFailure).toEqual({ error: "statement timeout" });
    const saved = save.mock.calls[0][0];
    expect(saved.map((s) => s.key)).toEqual(["streak-read|scraper_runs"]);

    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const next = await trackHealthHistory(
      {
        fetchFailures: [],
        structureWarnings: [],
        zeroStreaksReadError: "statement timeout",
        failedSources: [],
        now: tomorrow,
      },
      { load: async () => ({ snapshots: [snap(NOW, saved)] }), save },
    );
    expect(next.zeroStreaksReadFailure?.history).toMatchObject({ days: 2, isNew: false });

    const cleared = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [], failedSources: [], now: tomorrow },
      { load: async () => ({ snapshots: [snap(NOW, saved)] }), save },
    );
    expect(cleared.zeroStreaksReadFailure).toBeUndefined();
    expect(cleared.warningHistory.cleared).toEqual([
      "scraper_runs: dry-day counts could not be read",
    ]);
  });

  // #116: a failed Eventbrite cleanup write needs a duration like any other
  // warning: one timeout and a purge that fails every day must not read alike.
  it("tracks a failed Eventbrite cleanup step: saved, then days running, then cleared", async () => {
    const purge = { step: "purge" as const, error: "statement timeout", count: 1 };
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const input = { fetchFailures: [], structureWarnings: [], failedSources: [] };
    const first = await trackHealthHistory(
      { ...input, cleanupFailures: [purge], now: NOW },
      { load: async () => ({ snapshots: [] }), save },
    );
    expect(first.cleanupFailures).toEqual([purge]);
    const saved = save.mock.calls[0][0];
    expect(saved).toHaveLength(1);

    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const next = await trackHealthHistory(
      { ...input, cleanupFailures: [purge], now: tomorrow },
      { load: async () => ({ snapshots: [snap(NOW, saved)] }), save },
    );
    expect(next.cleanupFailures[0].history).toMatchObject({ days: 2, isNew: false });

    const cleared = await trackHealthHistory(
      { ...input, now: tomorrow },
      { load: async () => ({ snapshots: [snap(NOW, saved)] }), save },
    );
    expect(cleared.warningHistory.cleared).toEqual(["eventbrite: the ToS purge failed"]);
  });

  // PR #223 review: the cancel signal exists only on a run that tried to
  // cancel. A run whose sweep could not read its rows (or saw no 404) tried
  // nothing, so a still-unfixed cancel failure must not read as cleared and
  // come back the next day as NEW, day 1.
  it("carries a cancel failure through a run that attempted no cancel", async () => {
    const cancel = { step: "cancel" as const, error: "permission denied", count: 2 };
    const sweepRead = { step: "sweep-read" as const, error: "statement timeout", count: 1 };
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);
    const input = { fetchFailures: [], structureWarnings: [], failedSources: [] };
    const day1 = runDaysAgo(1, [cleanupFailureSignal(cancel)]);

    const day2 = await trackHealthHistory(
      { ...input, cleanupFailures: [sweepRead], skippedCleanupSteps: ["cancel"], now: NOW },
      { load: async () => ({ snapshots: [day1] }), save },
    );
    expect(day2.warningHistory.cleared).toEqual([]);
    const saved = save.mock.calls[0][0];
    expect(saved.map((s) => s.key)).toEqual([
      cleanupFailureSignal(sweepRead).key,
      cleanupFailureSignal(cancel).key,
    ]);

    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const day3 = await trackHealthHistory(
      { ...input, cleanupFailures: [cancel], now: tomorrow },
      { load: async () => ({ snapshots: [day1, snap(NOW, saved)] }), save },
    );
    expect(day3.cleanupFailures[0].history).toMatchObject({ days: 3, isNew: false });
  });

  it("clears a cancel failure once a run cancels without one", async () => {
    const cancel = { step: "cancel" as const, error: "permission denied", count: 2 };
    const out = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [], failedSources: [], now: NOW },
      {
        load: async () => ({ snapshots: [runDaysAgo(1, [cleanupFailureSignal(cancel)])] }),
        save: async () => null,
      },
    );
    expect(out.warningHistory.cleared).toEqual([
      "eventbrite: the 404 sweep's cancel writes failed",
    ]);
  });

  // PR #194 review: a run that skipped its abandoned-row check learned nothing
  // about abandoned rows. Read as "cleared", the warning came back the next
  // day as NEW, day 1: a 30-day stale row would never show its age.
  it("carries a skipped check's last warnings forward: not cleared, and the streak goes on", async () => {
    const stale = {
      source: "gbtb",
      selector: "abandonedRows",
      detail: "2 future active rows are no longer in the upstream listing",
    };
    const gbtbStale = structureWarningSignal(stale);
    const gbtbBreak = structureWarningSignal({ source: "gbtb", selector: "info", detail: "d" });
    const nparksStale = structureWarningSignal({ ...stale, source: "nparks" });
    const skip = {
      source: "gbtb",
      selector: "abandonedRows check",
      detail: "abandoned-row check skipped (read 1 of 3 pages)",
      skippedCheck: "abandonedRows",
    };
    const yesterday = runDaysAgo(1, [gbtbStale, gbtbBreak, nparksStale]);
    const save = vi.fn(async (_signals: HealthSignal[], _now: string) => null);

    const today = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [skip], failedSources: [], now: NOW },
      { load: async () => ({ snapshots: [yesterday] }), save },
    );

    // Only gbtb skipped the check: its other warning and nparks' did clear.
    expect(today.warningHistory.cleared).toEqual([gbtbBreak.label, nparksStale.label]);
    const saved = save.mock.calls[0][0];
    expect(saved.map((s) => s.key)).toEqual([structureWarningSignal(skip).key, gbtbStale.key]);

    // The next run checks again and still finds the rows: day 3, not new.
    const tomorrow = new Date(Date.parse(NOW) + 86_400_000).toISOString();
    const next = await trackHealthHistory(
      { fetchFailures: [], structureWarnings: [stale], failedSources: [], now: tomorrow },
      { load: async () => ({ snapshots: [yesterday, snap(NOW, saved)] }), save },
    );
    expect(next.structureWarnings[0].history).toMatchObject({ days: 3, isNew: false });
  });

  it("does not mutate the drained warnings", async () => {
    const f = { ...ESPLANADE_404 };
    await trackHealthHistory(
      { fetchFailures: [f], structureWarnings: [], failedSources: [], now: NOW },
      { load: async () => ({ snapshots: [runDaysAgo(1, [])] }), save: async () => null },
    );
    expect(f).not.toHaveProperty("history");
  });
});

/** The digest of the last of these daily runs, after `stored`. */
async function lastDigest(days: Array<() => void>, stored: HealthSnapshot[] = []) {
  const snapshots = [...stored];
  let text = "";
  for (const [i, day] of days.entries()) {
    day();
    const now = runDaysAgo(days.length - 1 - i, []).createdAt;
    const { fetchFailures, warningHistory } = await trackHealthHistory(
      { fetchFailures: drainFetchFailures(), structureWarnings: [], failedSources: [], now },
      {
        load: async () => ({ snapshots }),
        save: async (signals) => {
          snapshots.push(snap(now, signals));
          return null;
        },
      },
    );
    ({ text } = await renderHealthDigest({ fetchFailures, warningHistory }));
  }
  return text;
}

/** The lines under a block's heading, up to the next blank line. */
function block(text: string, heading: RegExp): string[] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => heading.test(l));
  if (at === -1) return [];
  const end = lines.findIndex((l, i) => i > at && !l.startsWith(" "));
  return lines.slice(at + 1, end === -1 ? undefined : end).map((l) => l.trim());
}
const CLEARED = /^✅ Cleared since the last run/;

/**
 * PR #470 review: most pages of a sweep answering 404 (`moved`, it escalates)
 * and a few dead links (no action) shared one history, so each took the
 * other's days and urls. Read from the digest, one stored run a day.
 */
describe("a source whose pages mostly answer 404, day by day (#442)", () => {
  beforeEach(() => resetFetchFailures());

  const pages = (name: string, n: number) =>
    Array.from({ length: n }, (_, i) => `https://e/${name}-${i}`);
  /** One sweep of `checked` pages in which `urls` answered 404. */
  const sweep = (urls: string[], checked: number, source = "nparks") =>
    recordSweepFailures(
      urls.map((url) => ({ source, url, status: 404 })),
      checked,
    );
  const deadLink = () => sweep(["https://e/dead"], 12);
  const massGone = () => sweep(["https://e/dead", ...pages("walk", 10)], 12);
  const clean = () => {};

  const MOVED = /^Fetch failures \(most pages answered 404/;
  const DEAD = /^Dead upstream links/;

  it("reads NEW on its first day, however long the source has had a dead link", async () => {
    const text = await lastDigest([deadLink, deadLink, deadLink, deadLink, deadLink, massGone]);

    expect(text).toContain(
      "nparks: 11 of 12 pages checked answered 404, so those pages were not read. NEW since the last run.",
    );
    expect(text).not.toContain("days running");
  });

  it("does not call the dead link cleared on a day most pages answer 404", async () => {
    // The page still answers 404; that day's one row holds every 404.
    expect(block(await lastDigest([deadLink, massGone]), CLEARED)).toEqual([]);
  });

  it("is named as cleared once the pages load again, and the dead link keeps its days", async () => {
    const text = await lastDigest([deadLink, deadLink, massGone, deadLink]);

    expect(block(text, CLEARED)).toEqual(["- nparks: most pages answered 404"]);
    expect(block(text, DEAD)).toEqual([
      "- nparks: HTTP 404 — 4+ days running; same urls as the last run (https://e/dead)",
    ]);
  });

  it("clears both once no page answers 404", async () => {
    expect(block(await lastDigest([deadLink, massGone, clean]), CLEARED)).toEqual([
      "- nparks: most pages answered 404",
      "- nparks: HTTP 404",
    ]);
  });

  it("keeps its own urls when another sweep of the source has dead links", async () => {
    const images = pages("image", 6);
    const run = (deadPrices: string[]) => () => {
      sweep(images, 6, "eventbrite");
      sweep(deadPrices, 100, "eventbrite");
    };
    const text = await lastDigest([run(pages("price", 1)), run(pages("price", 3))]);

    expect(block(text, MOVED)).toEqual([
      "- eventbrite: HTTP 404 ×6 — 2+ days running; same urls as the last run",
      ...images.slice(0, MAX_LISTED_URLS),
      "… +1 more",
    ]);
    expect(block(text, DEAD)).toEqual([
      "- eventbrite: HTTP 404 ×3 — 2+ days running; 2 new, 0 gone since the last run",
      "https://e/price-1 [new]",
      "https://e/price-2 [new]",
      "https://e/price-0",
    ]);
  });

  // A run stored before #442 knows one kind of 404. Written out as stored, not
  // built by `fetchFailureSignal`: this is what the table already holds.
  describe("on the first run after a run stored without `moved`", () => {
    const stored = [2, 1].map((d) =>
      runDaysAgo(d, [
        {
          key: "fetch|nparks|404|",
          label: "nparks: HTTP 404",
          source: "nparks",
          urls: ["https://e/dead"],
        },
      ]),
    );

    it("carries on a dead link that is still there: not NEW, nothing cleared", async () => {
      const text = await lastDigest([deadLink], stored);

      expect(block(text, DEAD)).toEqual([
        "- nparks: HTTP 404 — 3+ days running; same urls as the last run (https://e/dead)",
      ]);
      expect(block(text, CLEARED)).toEqual([]);
    });

    it("reads NEW when most pages answer 404, and clears nothing", async () => {
      const text = await lastDigest([massGone], stored);

      expect(text).toContain("so those pages were not read. NEW since the last run.");
      expect(block(text, CLEARED)).toEqual([]);
    });
  });
});

/**
 * #509: one page of 400 timing out (`scattered`, watched) and every page timing out
 * (a block, it escalates) shared one history, so a block on its first day read
 * "3 days running" and sent the operator to look for a cause two days back.
 */
describe("a source whose pages time out, a few and then all, day by day (#509)", () => {
  beforeEach(() => resetFetchFailures());

  const timeouts = (pages: number) => () =>
    recordSweepFailures(
      Array.from({ length: pages }, (_, i) => ({
        source: "eventbrite",
        url: `https://e/${i}`,
        error: "timeout",
      })),
      400,
    );
  const few = timeouts(1);
  const all = timeouts(300);

  it("reads NEW on the block's first day, and does not call the few timeouts cleared", async () => {
    const text = await lastDigest([few, few, all]);

    expect(text).toContain(
      "eventbrite: could not reach the site (timeout ×300), so those pages were not read. NEW since the last run.",
    );
    expect(block(text, CLEARED)).toEqual([]);
  });

  it("counts the block's own days", async () => {
    expect(await lastDigest([few, all, all])).toContain(
      "(timeout ×300), so those pages were not read. 2 days running.",
    );
  });

  it("names the block as cleared once only a few pages time out", async () => {
    const text = await lastDigest([few, all, few]);

    expect(block(text, CLEARED)).toEqual(["- eventbrite: timeout"]);
    expect(text).toContain("timeout on 1 of 400 pages checked");
  });

  it("names the few timeouts as cleared once every page loads", async () => {
    expect(block(await lastDigest([few, () => {}]), CLEARED)).toEqual([
      "- eventbrite: timeout on a few pages",
    ]);
  });

  // Written out as stored before #509, so a block that is already days old keeps them.
  it("carries on a block stored before the two were told apart", async () => {
    const stored = [2, 1].map((d) =>
      runDaysAgo(d, [
        { key: "fetch|eventbrite||timeout", label: "eventbrite: timeout", source: "eventbrite" },
      ]),
    );
    expect(await lastDigest([all], stored)).toContain("3+ days running.");
  });
});

describe("loadHealthHistory / saveHealthSnapshot", () => {
  beforeEach(() => mockFrom.mockReset());

  it("reads the last HISTORY_SCAN_DAYS of snapshots", async () => {
    const gte = vi.fn().mockResolvedValue({
      data: [
        { created_at: "2026-12-06T19:05:00Z", signals: [{ key: "k", label: "l", source: "s" }] },
      ],
      error: null,
    });
    mockFrom.mockReturnValue({ select: vi.fn().mockReturnValue({ gte }) });
    const out = await loadHealthHistory(NOW);
    expect(mockFrom).toHaveBeenCalledWith("scrape_health_snapshots");
    const since = Date.parse(gte.mock.calls[0][1] as string);
    expect(Date.parse(NOW) - since).toBe(HISTORY_SCAN_DAYS * 86_400_000);
    expect(out).toEqual({
      snapshots: [
        { createdAt: "2026-12-06T19:05:00Z", signals: [{ key: "k", label: "l", source: "s" }] },
      ],
    });
  });

  it("returns the error, not an empty history, when the read fails", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        gte: vi.fn().mockResolvedValue({ data: null, error: { message: "relation missing" } }),
      }),
    });
    expect(await loadHealthHistory(NOW)).toEqual({ error: "relation missing" });
  });

  it("drops a stored row whose signals are not a list, rather than crashing on it", async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        gte: vi.fn().mockResolvedValue({
          data: [
            { created_at: "2026-12-06T19:05:00Z", signals: "garbage" },
            { created_at: "2026-12-05T19:05:00Z", signals: [] },
          ],
          error: null,
        }),
      }),
    });
    expect(await loadHealthHistory(NOW)).toEqual({
      snapshots: [{ createdAt: "2026-12-05T19:05:00Z", signals: [] }],
    });
  });

  it("writes created_at explicitly with the signals", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ insert });
    const signals = [{ key: "k", label: "l", source: "s" }];
    expect(await saveHealthSnapshot(signals, NOW)).toBeNull();
    expect(mockFrom).toHaveBeenCalledWith("scrape_health_snapshots");
    expect(insert).toHaveBeenCalledWith({ created_at: NOW, signals });
  });

  it("returns the error message when the write fails", async () => {
    mockFrom.mockReturnValue({
      insert: vi.fn().mockResolvedValue({ error: { message: "permission denied" } }),
    });
    expect(await saveHealthSnapshot([], NOW)).toBe("permission denied");
  });
});
