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
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import type { SessionAuditRequest, SessionAuditResponse } from "@/lib/admin/contracts";
import { collectWork, fixFailedEvent } from "@/lib/admin/failed-events";
import {
  auditedReport,
  summarise,
  type AuditedEvent,
  type AuditedRun,
} from "@/lib/admin/session-audit";
import { readConfirmedIds } from "@/lib/admin/unconfirmed-events";
import { readErrorMessage } from "@/lib/read-error";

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

  const { data, error, status } = await supabase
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
  if (!data?.length) {
    return NextResponse.json({ error: "Runs not found" }, { status: 404 });
  }

  const runs = data as AuditedRun[];
  const { items, skipped } = collectWork(runs, MAX_EVENTS);
  const confirmed = await readConfirmedIds(
    supabase,
    items.map(({ event }) => event.id),
  );
  if ("error" in confirmed) return NextResponse.json(confirmed, { status: 500 });

  const events: AuditedEvent[] = [];
  for (const item of items) {
    events.push({ ...item, fix: await fixFailedEvent(supabase, apiKey, item, confirmed) });
  }

  const auditedAt = new Date().toISOString();
  const reportWriteErrors: SessionAuditResponse["report_write_errors"] = [];
  for (const run of runs) {
    const report = auditedReport(run, events, auditedAt);
    if (!report) continue;
    const write = await supabase
      .from("scraper_runs")
      .update({ extraction_report: report })
      .eq("id", run.id);
    if (write.error) {
      reportWriteErrors.push({
        source: run.source,
        error: readErrorMessage(write.error, write.status),
      });
    }
  }

  return NextResponse.json(
    summarise(runs, events, {
      audited_at: auditedAt,
      skipped,
      report_write_errors: reportWriteErrors,
    }),
  );
});
