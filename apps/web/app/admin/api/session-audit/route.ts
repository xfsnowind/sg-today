/**
 * POST /admin/api/session-audit
 * Runs DeepSeek on all failed extractions in a session (multiple run IDs).
 * Updates events in DB and patches extraction_report with ai_resolved/ai_failed/ai_unavailable counts.
 * A call that brings back no answer is reported as unavailable, with its reason,
 * and counted apart. A failed event write is reported as write_failed, with its
 * error, and counted apart too (ai_write_failed); a report that could not be
 * stored is named in report_write_errors. An event deleted since the run (the
 * write matched no row) is reported as gone and counted apart (ai_gone).
 * Without DEEPSEEK_API_KEY the audit does not run (503).
 * Body: { run_ids: string[] }
 */

export const runtime = "edge";

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";
import { readErrorMessage } from "@/lib/read-error";
import { askDateAnswer, type UnavailableReason } from "@/lib/admin-deepseek";

const CONFIDENCE_THRESHOLD = 80;
const MAX_EVENTS = 120; // cap per call to stay within timeout

interface FailedEvent {
  id: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  issue: string;
}

interface RunReport {
  total: number;
  ok: number;
  midnight_utc: number;
  needs_review: number;
  failed_events: FailedEvent[];
  ai_resolved?: number;
  ai_failed?: number;
  ai_unavailable?: number;
  ai_write_failed?: number;
  ai_gone?: number;
}

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPSEEK_API_KEY is not set, so the AI audit cannot run" },
      { status: 503 },
    );
  }
  const body = (await request.json()) as { run_ids: string[] };
  const { run_ids } = body;
  if (!run_ids?.length) {
    return NextResponse.json({ error: "run_ids required" }, { status: 400 });
  }

  const supabase = getAdminSupabase();

  const {
    data: runs,
    error,
    status,
  } = await supabase.from("scraper_runs").select("id, source, extraction_report").in("id", run_ids);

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
    const report = run.extraction_report as RunReport | null;
    if (!report) continue;
    for (const ev of report.failed_events ?? []) {
      if (ev.raw_date_text && ev.issue !== "no_time_in_source") {
        workQueue.push({ runId: run.id, source: run.source, event: ev });
      }
    }
  }

  const toProcess = workQueue.slice(0, MAX_EVENTS);
  const skipped = workQueue.length - toProcess.length;

  // Track per-run results
  const runResults = new Map<
    string,
    {
      resolved: number;
      failed: number;
      unavailable: number;
      writeFailed: number;
      gone: number;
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
      source: run.source,
    });
  }

  // Track per-event audit outcomes for the detail table
  const auditRows: {
    source: string;
    title: string;
    source_url: string | null;
    raw_date_text: string | null;
    issue: string;
    ai_result: "resolved" | "failed" | "unavailable" | "write_failed" | "gone";
    unavailable_reason?: UnavailableReason;
    write_error?: string;
    extracted_start: string | null;
    confidence: number | null;
  }[] = [];

  let totalAiResolved = 0;
  let totalAiFailed = 0;
  let totalAiUnavailable = 0;
  let totalAiWriteFailed = 0;
  let totalAiGone = 0;

  for (const { runId, source, event } of toProcess) {
    const extracted = await askDateAnswer(apiKey, source, event.raw_date_text!);
    const runStat = runResults.get(runId)!;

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
    let write;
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

      write = await supabase
        .from("events")
        .update({
          start_time: startTime,
          ...(endTime ? { end_time: endTime } : {}),
          review_status: "auto_resolved",
          deepseek_response: { extracted, confidence: extracted.confidence },
        })
        .eq("id", event.id)
        .select("id");
    } else {
      write = await supabase
        .from("events")
        .update({ review_status: "needs_review" })
        .eq("id", event.id)
        .select("id");
    }

    // A write that fails leaves the event as it was, so the row is counted as
    // write_failed with the error, never as resolved or failed (#287). The ids
    // come from the run's report, and the event may have been deleted since:
    // a write that matched no row is counted as gone (#362).
    if (write.error) {
      runStat.writeFailed++;
      totalAiWriteFailed++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "write_failed",
        write_error: readErrorMessage(write.error, write.status),
        extracted_start: null,
        confidence: extracted.confidence,
      });
    } else if (!write.data?.length) {
      runStat.gone++;
      totalAiGone++;
      auditRows.push({
        source,
        title: event.title,
        source_url: event.source_url,
        raw_date_text: event.raw_date_text,
        issue: event.issue,
        ai_result: "gone",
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
  const reportWriteErrors: { source: string; error: string }[] = [];
  for (const run of runs) {
    const stat = runResults.get(run.id);
    if (!stat) continue;
    // No answer came back for any of this run's rows, so it was not audited.
    // Keep the report of its last real audit. A row whose write failed did get
    // an answer, so its run was audited, and so did a row whose event was gone.
    const answered = stat.resolved + stat.failed + stat.writeFailed + stat.gone;
    if (stat.unavailable > 0 && answered === 0) continue;
    const existingReport = (run.extraction_report as RunReport) ?? {};
    const write = await supabase
      .from("scraper_runs")
      .update({
        extraction_report: {
          ...existingReport,
          ai_resolved: stat.resolved,
          ai_failed: stat.failed,
          ai_unavailable: stat.unavailable,
          ai_write_failed: stat.writeFailed,
          ai_gone: stat.gone,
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

  // Aggregate stats across all runs
  const totalEvents = runs.reduce(
    (s, r) => s + ((r.extraction_report as RunReport)?.total ?? 0),
    0,
  );
  const totalByRules = runs.reduce((s, r) => s + ((r.extraction_report as RunReport)?.ok ?? 0), 0);
  const totalMidnight = runs.reduce(
    (s, r) => s + ((r.extraction_report as RunReport)?.midnight_utc ?? 0),
    0,
  );
  const totalNeedsReview = runs.reduce(
    (s, r) => s + ((r.extraction_report as RunReport)?.needs_review ?? 0),
    0,
  );

  const bySource = runs.map((run) => {
    const report = run.extraction_report as RunReport | null;
    const stat = runResults.get(run.id)!;
    return {
      source: run.source,
      total: report?.total ?? 0,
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
    skipped,
    by_source: bySource,
    audit_rows: auditRows,
    report_write_errors: reportWriteErrors,
  });
}
