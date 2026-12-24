/**
 * POST /admin/api/session-audit
 * Runs DeepSeek on all failed extractions in a session (multiple run IDs).
 * Updates events in DB and patches extraction_report with ai_resolved/ai_failed/ai_unavailable counts.
 * A call that brings back no answer is reported as unavailable, with its reason,
 * and counted apart. A failed event write is reported as write_failed, with its
 * error, and counted apart too (ai_write_failed); a report that could not be
 * stored is named in report_write_errors. An event deleted since the run (the
 * write matched no row) is reported as gone and counted apart (ai_gone), and so
 * is an event that the operator has confirmed: nothing is asked about it and it
 * is reported as skipped_confirmed (ai_skipped_confirmed, #124).
 * Without DEEPSEEK_API_KEY the audit does not run (503).
 * Body: { run_ids: string[] }
 */

export const runtime = "edge";

import { NextResponse } from "next/server";
import type { ExtractionReport, FailedEvent } from "@sg-today/types";
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import type { AuditRow, SessionAuditRequest, SessionAuditResponse } from "@/lib/admin/contracts";
import { hasExtractionReport } from "@/lib/admin/run-sessions";
import { readErrorMessage } from "@/lib/read-error";
import { askDateAnswer } from "@/lib/admin/admin-deepseek";
import { readConfirmedIds, updateUnlessConfirmed } from "@/lib/admin/unconfirmed-events";

const CONFIDENCE_THRESHOLD = 80;
const MAX_EVENTS = 120; // cap per call to stay within timeout

export const POST = adminRoute<SessionAuditResponse>(async (request) => {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPSEEK_API_KEY is not set, so the AI audit cannot run" },
      { status: 503 },
    );
  }
  const { run_ids } = (await request.json()) as Partial<SessionAuditRequest>;
  if (!run_ids?.length) {
    return NextResponse.json({ error: "run_ids required" }, { status: 400 });
  }

  const supabase = getAdminSupabase();

  const {
    data: runs,
    error,
    status,
  } = await supabase
    .from("scraper_runs")
    .select("id, source, events_found, extraction_report")
    .in("id", run_ids);

  // A failed read is not a missing run (#256).
  if (error) {
    return NextResponse.json(
      { error: `Couldn't read the runs: ${readErrorMessage(error, status)}` },
      { status: 500 },
    );
  }
  if (!runs?.length) {
    return NextResponse.json({ error: "Runs not found" }, { status: 404 });
  }

  // Collect all fixable events across runs (cap total)
  type WorkItem = { runId: string; source: string; event: FailedEvent };
  const workQueue: WorkItem[] = [];

  for (const run of runs) {
    const report = run.extraction_report as ExtractionReport | null;
    if (!report) continue;
    for (const ev of report.failed_events ?? []) {
      if (ev.raw_date_text && ev.issue !== "no_time_in_source") {
        workQueue.push({ runId: run.id, source: run.source, event: ev });
      }
    }
  }

  const toProcess = workQueue.slice(0, MAX_EVENTS);
  const skipped = workQueue.length - toProcess.length;

  const confirmed = await readConfirmedIds(
    supabase,
    toProcess.map(({ event }) => event.id),
  );
  if ("error" in confirmed) return NextResponse.json(confirmed, { status: 500 });

  // Track per-run results
  const runResults = new Map<
    string,
    {
      resolved: number;
      failed: number;
      unavailable: number;
      writeFailed: number;
      gone: number;
      skippedConfirmed: number;
      source: string;
    }
  >();
  for (const run of runs) {
    runResults.set(run.id, {
      resolved: 0,
      failed: 0,
      unavailable: 0,
      writeFailed: 0,
      gone: 0,
      skippedConfirmed: 0,
      source: run.source,
    });
  }

  // Track per-event audit outcomes for the detail table
  const auditRows: AuditRow[] = [];

  let totalAiResolved = 0;
  let totalAiFailed = 0;
  let totalAiUnavailable = 0;
  let totalAiWriteFailed = 0;
  let totalAiGone = 0;
  let totalAiSkippedConfirmed = 0;

  for (const { runId, source, event } of toProcess) {
    const runStat = runResults.get(runId)!;
    if (confirmed.has(event.id)) {
      runStat.skippedConfirmed++;
      totalAiSkippedConfirmed++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "skipped_confirmed",
        extracted_start: null,
        confidence: null,
      });
      continue;
    }

    const extracted = await askDateAnswer(apiKey, source, event.raw_date_text!);
    if ("unavailable" in extracted) {
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "unavailable",
        unavailable_reason: extracted.unavailable,
        extracted_start: null,
        confidence: null,
      });
      runStat.unavailable++;
      totalAiUnavailable++;
      continue;
    }

    const resolve = extracted.confidence >= CONFIDENCE_THRESHOLD && !!extracted.start_date;
    let update: Record<string, unknown> = { review_status: "needs_review" };
    if (resolve) {
      const startTime = extracted.start_time
        ? `${extracted.start_date}T${extracted.start_time}:00+08:00`
        : `${extracted.start_date}T00:00:00+08:00`;
      const endTime =
        extracted.end_date && extracted.end_time
          ? `${extracted.end_date}T${extracted.end_time}:00+08:00`
          : extracted.end_date
            ? `${extracted.end_date}T00:00:00+08:00`
            : null;

      update = {
        start_time: startTime,
        ...(endTime ? { end_time: endTime } : {}),
        review_status: "auto_resolved",
        deepseek_response: { extracted, confidence: extracted.confidence },
      };
    }

    // An event that was not written is as it was, so its row says why instead of
    // resolved or failed (#287).
    const write = await updateUnlessConfirmed(supabase, event.id, update);
    if (write.status === "write_failed") {
      runStat.writeFailed++;
      totalAiWriteFailed++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "write_failed",
        write_error: write.error,
        extracted_start: null,
        confidence: extracted.confidence,
      });
    } else if (write.status !== "written") {
      if (write.status === "gone") {
        runStat.gone++;
        totalAiGone++;
      } else {
        runStat.skippedConfirmed++;
        totalAiSkippedConfirmed++;
      }
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: write.status,
        extracted_start: null,
        confidence: extracted.confidence,
      });
    } else if (resolve) {
      runStat.resolved++;
      totalAiResolved++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "resolved",
        extracted_start: extracted.start_date,
        confidence: extracted.confidence,
      });
    } else {
      runStat.failed++;
      totalAiFailed++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "failed",
        extracted_start: null,
        confidence: extracted?.confidence ?? null,
      });
    }
  }

  // Patch each run's extraction_report with ai stats
  const auditedAt = new Date().toISOString();
  const reportWriteErrors: SessionAuditResponse["report_write_errors"] = [];
  for (const run of runs) {
    const stat = runResults.get(run.id);
    if (!stat) continue;
    const report = run.extraction_report as ExtractionReport | null;
    // Nothing of this run was audited, and the page cannot read a report without its events.
    if (!hasExtractionReport(report)) continue;
    // No answer came back for any of this run's rows, so it was not audited.
    // Keep the report of its last real audit. A row whose write failed did get
    // an answer, so its run was audited, and so did a row whose event was gone.
    const answered = stat.resolved + stat.failed + stat.writeFailed + stat.gone;
    if (stat.unavailable > 0 && answered === 0) continue;
    const write = await supabase
      .from("scraper_runs")
      .update({
        extraction_report: {
          ...report,
          ai_resolved: stat.resolved,
          ai_failed: stat.failed,
          ai_unavailable: stat.unavailable,
          ai_write_failed: stat.writeFailed,
          ai_gone: stat.gone,
          ai_skipped_confirmed: stat.skippedConfirmed,
          ai_audited_at: auditedAt,
        },
      })
      .eq("id", run.id);
    if (write.error) {
      reportWriteErrors.push({
        source: run.source,
        error: readErrorMessage(write.error, write.status),
      });
    }
  }

  // Aggregate stats across all runs. A run without a report counts what it found, as on
  // the page (`groupSessions`).
  const eventsOf = (run: (typeof runs)[number]): number =>
    (run.extraction_report as ExtractionReport | null)?.total ?? run.events_found;
  const totalEvents = runs.reduce((s, r) => s + eventsOf(r), 0);
  const totalByRules = runs.reduce(
    (s, r) => s + ((r.extraction_report as ExtractionReport)?.ok ?? 0),
    0,
  );
  const totalMidnight = runs.reduce(
    (s, r) => s + ((r.extraction_report as ExtractionReport)?.midnight_utc ?? 0),
    0,
  );
  const totalNeedsReview = runs.reduce(
    (s, r) => s + ((r.extraction_report as ExtractionReport)?.needs_review ?? 0),
    0,
  );

  const bySource = runs.map((run) => {
    const report = run.extraction_report as ExtractionReport | null;
    const stat = runResults.get(run.id)!;
    return {
      source: run.source,
      total: eventsOf(run),
      by_rules: report?.ok ?? 0,
      midnight_utc: report?.midnight_utc ?? 0,
      needs_review: report?.needs_review ?? 0,
      ai_resolved: stat.resolved,
      ai_failed: stat.failed,
    };
  });

  return NextResponse.json({
    audited_at: auditedAt,
    total: totalEvents,
    by_rules: totalByRules,
    midnight_utc: totalMidnight,
    needs_review: totalNeedsReview,
    ai_resolved: totalAiResolved,
    ai_failed: totalAiFailed,
    still_failed: totalAiFailed,
    ai_unavailable: totalAiUnavailable,
    ai_write_failed: totalAiWriteFailed,
    ai_gone: totalAiGone,
    ai_skipped_confirmed: totalAiSkippedConfirmed,
    skipped,
    by_source: bySource,
    audit_rows: auditRows,
    report_write_errors: reportWriteErrors,
  });
});
