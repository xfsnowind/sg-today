// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ExtractionReport, ScraperRun } from "@sg-today/types";
import {
  dayLabel,
  dayTimeLabel,
  durationLabel,
  groupSessions,
  mergeRunsBySource,
  pct,
  storedAuditSummary,
  timeLabel,
  toAuditSummary,
} from "@/lib/admin/run-sessions";
import type { AuditRow } from "@/lib/admin/contracts";

const run = (
  source: string,
  started_at: string,
  { report, ...rest }: Partial<ScraperRun> & { report?: Partial<ExtractionReport> } = {},
): ScraperRun => ({
  id: `${source}-${started_at}`,
  source,
  started_at,
  finished_at: null,
  events_found: 0,
  events_created: 0,
  events_updated: 0,
  status: "success",
  error_message: null,
  extraction_report: report
    ? {
        generated_at: started_at,
        source,
        total: 0,
        ok: 0,
        midnight_utc: 0,
        needs_review: 0,
        failed_events: [],
        ...report,
      }
    : null,
  ...rest,
});

const sources = (runs: ScraperRun[]) => runs.map((r) => r.source);

describe("groupSessions", () => {
  it("has no session without runs", () => {
    expect(groupSessions([])).toEqual([]);
  });

  it("opens a new session at a gap of exactly 30 minutes, not a millisecond before", () => {
    const at = (second: string) => [
      run("a", "2026-08-13T03:00:00.000Z"),
      run("b", `2026-08-13T03:${second}Z`),
    ];
    expect(groupSessions(at("29:59.999")).map((s) => sources(s.runs))).toEqual([["a", "b"]]);
    expect(groupSessions(at("30:00.000")).map((s) => sources(s.runs))).toEqual([["b"], ["a"]]);
  });

  it("measures the gap from the run before, so a session can last longer than 30 minutes", () => {
    const runs = ["03:00", "03:20", "03:40"].map((t, i) => run(`s${i}`, `2026-08-13T${t}:00Z`));
    expect(groupSessions(runs)).toHaveLength(1);
    expect(groupSessions(runs, 20 * 60_000)).toHaveLength(3);
  });

  it("lists the newest session first and the sources of each by name, for runs in any order", () => {
    const runs = [
      run("sistic", "2026-08-12T03:00:00Z"),
      run("nlb", "2026-08-13T03:05:00Z"),
      run("gbtb", "2026-08-13T03:10:00Z"),
      run("visitsg", "2026-08-13T03:00:00Z"),
    ];
    const sessions = groupSessions(runs);
    expect(sessions.map((s) => [s.key, s.startTime, sources(s.runs)])).toEqual([
      ["2026-08-13T03:00:00Z", "2026-08-13T03:00:00Z", ["gbtb", "nlb", "visitsg"]],
      ["2026-08-12T03:00:00Z", "2026-08-12T03:00:00Z", ["sistic"]],
    ]);
    expect(sources(runs)).toEqual(["sistic", "nlb", "gbtb", "visitsg"]);
  });

  it("ends at the latest finish, which need not be the last run's", () => {
    const [session] = groupSessions([
      run("slow", "2026-08-13T03:00:00Z", { finished_at: "2026-08-13T03:25:00Z" }),
      run("fast", "2026-08-13T03:10:00Z", { finished_at: "2026-08-13T03:11:00Z" }),
    ]);
    expect(session.endTime).toBe("2026-08-13T03:25:00Z");
  });

  it("counts a run without a finish as ended when it started", () => {
    const [session] = groupSessions([
      run("done", "2026-08-13T03:00:00Z", { finished_at: "2026-08-13T03:02:00Z" }),
      run("running", "2026-08-13T03:10:00Z"),
    ]);
    expect(session.endTime).toBe("2026-08-13T03:10:00Z");
  });

  it("totals the reports, and takes the events found of a run that has none", () => {
    const [session] = groupSessions([
      run("a", "2026-08-13T03:00:00Z", {
        events_found: 99,
        report: { total: 10, ok: 6, midnight_utc: 3, needs_review: 1 },
      }),
      run("b", "2026-08-13T03:01:00Z", {
        report: { total: 5, ok: 4, midnight_utc: 0, needs_review: 1 },
      }),
      run("c", "2026-08-13T03:02:00Z", { events_found: 7 }),
    ]);
    expect(session).toMatchObject({
      totalEvents: 22,
      totalOk: 10,
      totalMidnight: 3,
      totalNeeds: 2,
      hasFailedSource: false,
    });
  });

  it("counts apart the events that a report covers, so a run without one does not lower the rate", () => {
    const [session] = groupSessions([
      run("a", "2026-08-13T03:00:00Z", {
        report: { total: 100, ok: 95, midnight_utc: 5, needs_review: 0 },
      }),
      run("unread", "2026-08-13T03:01:00Z", { events_found: 300 }),
    ]);
    expect(session).toMatchObject({ totalEvents: 400, totalReported: 100, totalOk: 95 });
  });

  it("totals nothing as zero, and flags a failed source", () => {
    const [session] = groupSessions([run("a", "2026-08-13T03:00:00Z", { status: "failed" })]);
    expect(session).toMatchObject({
      totalEvents: 0,
      totalOk: 0,
      totalMidnight: 0,
      totalNeeds: 0,
      hasFailedSource: true,
    });
  });
});

describe("a report that an AI audit left with its own fields only (#608)", () => {
  const audited = run("luma", "2026-08-13T03:00:00Z", { events_found: 10 });
  audited.extraction_report = {
    ai_resolved: 0,
    ai_failed: 0,
    ai_audited_at: "2026-08-13T09:00:00Z",
  } as ExtractionReport;

  it("reads as no report", () => {
    const [session] = groupSessions([audited]);
    expect(session.runs[0].extraction_report).toBeNull();
    expect(session.totalEvents).toBe(10);
  });
});

describe("mergeRunsBySource", () => {
  const first = run("sistic", "2026-08-13T03:00:00Z", {
    status: "failed",
    error_message: "HTTP 403",
    events_found: 3,
    events_created: 1,
    events_updated: 2,
    report: { total: 3, ok: 3 },
  });
  const second = run("sistic", "2026-08-13T03:10:00Z", {
    events_found: 10,
    events_created: 4,
    events_updated: 6,
    report: { total: 10, ok: 9 },
  });

  it("keeps the latest run of a source, with the counts of all its runs and the newest report", () => {
    const merged = {
      ...second,
      events_found: 13,
      events_created: 5,
      events_updated: 8,
      runCount: 2,
      reportRunId: second.id,
    };
    expect(mergeRunsBySource([first, second])).toEqual([merged]);
    expect(mergeRunsBySource([second, first])).toEqual([merged]);
  });

  it("falls back to an older report when the latest run has none, and says whose it is", () => {
    const [merged] = mergeRunsBySource([first, { ...second, extraction_report: null }]);
    expect(merged.extraction_report).toEqual(first.extraction_report);
    expect(merged.reportRunId).toBe(first.id);
    expect(merged.id).toBe(second.id);
    expect(merged.status).toBe("success");
  });

  it("has no report when no run has one", () => {
    const [merged] = mergeRunsBySource([run("nlb", "2026-08-13T03:00:00Z")]);
    expect(merged).toMatchObject({ extraction_report: null, runCount: 1 });
  });

  it("lists the sources by name", () => {
    const runs = ["nlb", "gbtb", "visitsg", "gbtb"].map((s, i) =>
      run(s, `2026-08-13T03:0${i}:00Z`),
    );
    expect(mergeRunsBySource(runs).map((r) => [r.source, r.runCount])).toEqual([
      ["gbtb", 2],
      ["nlb", 1],
      ["visitsg", 1],
    ]);
  });
});

describe("storedAuditSummary", () => {
  const stored = (...reports: (Partial<ExtractionReport> | undefined)[]) => {
    const [session] = groupSessions(
      reports.map((report, i) => run(`s${i}`, `2026-08-13T03:0${i}:00Z`, { report })),
    );
    return storedAuditSummary(session);
  };
  const counts = { total: 10, ok: 6, midnight_utc: 3, needs_review: 1 };

  it("is null when no run was audited", () => {
    expect(stored(counts, undefined)).toBeNull();
  });

  it("totals the audited runs with the counts of the whole session", () => {
    const audit = {
      ai_resolved: 1,
      ai_failed: 2,
      ai_unavailable: 3,
      ai_write_failed: 4,
      ai_gone: 5,
      ai_skipped_confirmed: 6,
      ai_audited_at: "2026-08-13T04:00:00Z",
    };
    expect(stored({ ...counts, ...audit }, { ...counts, ...audit }, counts, undefined)).toEqual({
      total: 30,
      byRules: 18,
      midnight: 9,
      needsReview: 3,
      aiResolved: 2,
      aiFailed: 4,
      aiUnavailable: 6,
      aiWriteFailed: 8,
      aiGone: 10,
      aiSkippedConfirmed: 12,
      auditedAt: null,
      bySource: null,
      rows: null,
      reportWriteErrors: null,
    });
  });

  it("counts zero for what an older audit did not store", () => {
    expect(stored({ ai_audited_at: "2026-08-13T04:00:00Z", ai_resolved: 1 })).toMatchObject({
      total: 0,
      aiResolved: 1,
      aiFailed: 0,
      aiUnavailable: 0,
      aiWriteFailed: 0,
      aiGone: 0,
      aiSkippedConfirmed: 0,
    });
  });
});

describe("toAuditSummary", () => {
  it("takes each count, the lists and the time from the route's answer", () => {
    const bySource = {
      source: "nlb",
      total: 1,
      by_rules: 1,
      midnight_utc: 0,
      needs_review: 0,
      ai_resolved: 0,
      ai_failed: 0,
    };
    const row: AuditRow = {
      source: "nlb",
      title: "Talk",
      source_url: null,
      raw_date_text: null,
      issue: "needs_review",
      extracted_start: null,
      confidence: null,
      ai_result: "gone",
    };
    const error = { source: "nlb", error: "timeout" };
    expect(
      toAuditSummary({
        audited_at: "2026-08-13T04:00:00Z",
        total: 1,
        by_rules: 2,
        midnight_utc: 3,
        needs_review: 4,
        ai_resolved: 5,
        ai_failed: 6,
        still_failed: 7,
        ai_unavailable: 8,
        ai_write_failed: 9,
        ai_gone: 10,
        ai_skipped_confirmed: 12,
        skipped: 11,
        by_source: [bySource],
        audit_rows: [row],
        report_write_errors: [error],
      }),
    ).toEqual({
      total: 1,
      byRules: 2,
      midnight: 3,
      needsReview: 4,
      aiResolved: 5,
      aiFailed: 6,
      aiUnavailable: 8,
      aiWriteFailed: 9,
      aiGone: 10,
      aiSkippedConfirmed: 12,
      auditedAt: "2026-08-13T04:00:00Z",
      bySource: [bySource],
      rows: [row],
      reportWriteErrors: [error],
    });
  });
});

describe("durationLabel", () => {
  it.each([
    ["2026-08-13T03:00:00.000Z", "0s"],
    ["2026-08-13T03:00:59.400Z", "59s"],
    ["2026-08-13T03:00:59.500Z", "1m 0s"],
    ["2026-08-13T04:02:05.000Z", "62m 5s"],
  ])("to %s is %s", (end, label) => {
    expect(durationLabel("2026-08-13T03:00:00.000Z", end)).toBe(label);
  });

  it("is null for a run without a finish", () => {
    expect(durationLabel("2026-08-13T03:00:00Z", null)).toBeNull();
  });
});

describe("pct", () => {
  it("rounds to whole percents and has none of zero", () => {
    expect([pct(1, 3), pct(2, 3), pct(0, 5), pct(5, 5)]).toEqual(["33%", "67%", "0%", "100%"]);
    expect(pct(0, 0)).toBe("—");
  });
});

describe("the time labels", () => {
  it("are Singapore times, on the Singapore day", () => {
    const iso = "2026-08-12T19:05:00Z";
    expect(dayTimeLabel(iso)).toBe("13 Aug, 03:05 am");
    expect(dayLabel(iso)).toBe("Thu, 13 Aug");
    expect(timeLabel(iso)).toBe("03:05 am");
  });
});
