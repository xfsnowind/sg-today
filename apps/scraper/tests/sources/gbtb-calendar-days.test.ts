import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real date pipeline runs, with two of the rules that production has
// learned for gbtb. DeepSeek stays out: the date-backstop boundary is mocked.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";

const MONTHS =
  "const M={Jan:'01',Feb:'02',Mar:'03',Apr:'04',May:'05',Jun:'06',Jul:'07',Aug:'08',Sep:'09',Oct:'10',Nov:'11',Dec:'12'};" +
  "const day=(d,m,y)=>y+'-'+M[m]+'-'+d.padStart(2,'0');";
const learnedRule = (pattern_name: string, regex_pattern: string, body: string) => ({
  id: pattern_name,
  source: "gbtb",
  pattern_name,
  regex_pattern,
  extract_logic: `function(text) { ${MONTHS} const m = text.match(new RegExp(${JSON.stringify(regex_pattern)})); ${body} }`,
  is_active: true,
  priority: 5,
  created_at: "2026-05-01T00:00:00Z",
});
const RULES = [
  // Gives a first day without a year the year of the last.
  learnedRule(
    "date_range_with_various_timings",
    String.raw`^(?:\w{3},\s+)?(\d{1,2})\s+(\w{3})\s*(\d{4})?\s*[–-]\s*(?:\w{3},\s+)?(\d{1,2})\s+(\w{3})\s*(\d{4})`,
    "return { start: null, end: null, date: day(m[1], m[2], m[3] || m[6]), endDate: day(m[4], m[5], m[6]) };",
  ),
  // Finds its day anywhere, the last day of a range with it.
  learnedRule(
    "date_time_range_gbtb",
    String.raw`\w{3},\s+(\d{1,2})\s+(\w+)\s+(\d{4})\s+(\d{1,2})\.(\d{2})(am|pm)\s*[–-]\s*(\d{1,2})\.(\d{2})(am|pm)`,
    "return { start: '09:00', end: '21:00', date: day(m[1], m[2], m[3]), endDate: day(m[1], m[2], m[3]) };",
  ),
];

/** Scrape a listing with this one event, and return its row. */
async function scrape(days: string, hours = "9.00am - 9.00pm") {
  mockFetch.mockImplementation(async () => ({
    ok: true,
    text: async () => "<html></html>",
    json: async () => ({
      items: [
        {
          title: "Orchid Show",
          info: `<span class="gbb-event">${days}</span> <span class="gbb-hours">${hours}</span> <span class="gbb-location">Flower Dome</span>`,
          url: "/en/things-to-do/calendar-of-events/orchid-show.html",
        },
      ],
      totalPages: 1,
      currentPageNum: 1,
      resultTotal: 1,
    }),
  }));
  await scrapeGBTB();
  const [[row]] = vi.mocked(upsertEvents).mock.calls[0];
  return row;
}
const named = () => drainStructureWarnings().map((w) => [w.kind, w.detail]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T19:00:00Z")); // 03:00 SGT, Sun 20 Dec 2026
  db.reset({ date_format_rules: RULES });
  clearRuleCache();
  drainRuleFailures();
  resetStructureWarnings();
});
afterEach(() => vi.useRealTimers());

// #599: the learned rule made the same mistake as the parser, and runs before it.
describe("scrapeGBTB: a range across New Year whose first day has no year", () => {
  it.each([
    ["Mon, 28 Dec - Sun, 3 Jan 2027", "2026-12-28", "2027-01-03"],
    ["Fri, 13 Nov - Sun, 3 Jan 2027", "2026-11-13", "2027-01-03"],
  ])("starts '%s' in the year before", async (days, start, end) => {
    const row = await scrape(days);

    expect(row.start_time).toBe(`${start}T09:00:00+08:00`);
    expect(row.end_time).toBe(`${end}T21:00:00+08:00`);
    const sessions = row._pendingOccurrences!.map((o) => o.date);
    expect([sessions[0], sessions.at(-1)]).toEqual([start, end]);
    expect(applyDateAutoFix).not.toHaveBeenCalled();
    expect(named()).toEqual([]);
  });

  it("leaves a range within one year to the learned rule", async () => {
    const row = await scrape("Mon, 1 Mar - Mon, 31 May 2027");
    expect(row.start_time).toBe("2027-03-01T00:00:00+08:00");
    expect(row.end_time).toBe("2027-05-31T00:00:00+08:00");
  });
});

/** #598 */
describe("scrapeGBTB: a day that is not on the calendar", () => {
  it("ends the range, and its sessions, on the last day of that month", async () => {
    const row = await scrape("Mon, 1 Mar - Sat, 31 Apr 2027");

    expect(row.start_time).toBe("2027-03-01T09:00:00+08:00");
    expect(row.end_time).toBe("2027-04-30T21:00:00+08:00");
    expect(row._pendingOccurrences!.at(-1)!.date).toBe("2027-04-30");
    expect(applyDateAutoFix).not.toHaveBeenCalled();
    expect(named()).toEqual([
      ["unwritten", '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30'],
    ]);
    // The learned rule is right about every other label.
    expect(drainRuleFailures()).toEqual([]);
  });

  // The second learned rule and the shared parser both take 5 Mar for the start.
  it("holds a range without a first day on today for the backstop, with no sessions", async () => {
    const row = await scrape("Sun, 30 Feb - Fri, 5 Mar 2027");

    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    expect(new Date(row.start_time).toISOString()).toBe("2026-12-19T16:00:00.000Z");
    expect(row.end_time).toBeNull();
    // Every day from today to 5 Mar is no day the page names.
    expect(row.is_recurring).toBeFalsy();
    expect(row._pendingOccurrences).toBeUndefined();
    expect(named()).toEqual([
      ["unwritten", '"30 Feb 2027" is not on the calendar, so no date was read from it'],
    ]);
  });

  it("gives such a range its sessions once the backstop has found the first day", async () => {
    vi.mocked(applyDateAutoFix).mockImplementationOnce(async (event) => {
      event.start_time = "2027-02-28T09:00:00+08:00";
      event.end_time = "2027-03-05T21:00:00+08:00";
      event.review_status = "auto_resolved";
    });

    const row = await scrape("Sun, 30 Feb - Fri, 5 Mar 2027");

    const sessions = row._pendingOccurrences!.map((o) => o.date);
    expect([sessions[0], sessions.at(-1)]).toEqual(["2027-02-28", "2027-03-05"]);
  });
});

// #620: the listing's `info` is HTML, and its editor puts a non-breaking space
// beside the dash. No date pattern reads one.
describe("scrapeGBTB: a non-breaking space in the date label", () => {
  beforeEach(() => db.reset({ date_format_rules: [] }));

  it.each([
    ["Fri, 13 Nov -&nbsp;Thu, 31 Dec 2026", "2026-11-13", "2026-12-31"],
    ["Fri, 13 Nov&nbsp;-&nbsp;Thu, 31 Dec 2026", "2026-11-13", "2026-12-31"],
    ["Fri, 13 Nov -\u00a0Thu, 31 Dec 2026", "2026-11-13", "2026-12-31"],
    ["Thu, 11 Dec 2025 -&nbsp;Sun, 31 Jan 2027", "2025-12-11", "2027-01-31"],
    ["Fri, 12 Nov&nbsp;2027 - Sun, 2 Jan 2028", "2027-11-12", "2028-01-02"],
    ["Sat, 9 Jan -&nbsp;Sun, 10 Jan 2027", "2027-01-09", "2027-01-10"],
  ])("reads both days of '%s'", async (days, start, end) => {
    const row = await scrape(days);

    expect(row.start_time).toBe(`${start}T09:00:00+08:00`);
    expect(row.end_time).toBe(`${end}T21:00:00+08:00`);
    expect(row.raw_date_text).toMatch(/^[^&\u00a0]+Flower Dome$/);
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("reads the closing time behind one", async () => {
    const row = await scrape("Sat, 9 Jan 2027", "10.00am -&nbsp;5.00pm");

    expect(row.start_time).toBe("2027-01-09T10:00:00+08:00");
    expect(row.end_time).toBe("2027-01-09T17:00:00+08:00");
  });
});
