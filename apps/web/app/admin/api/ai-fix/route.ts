/**
 * POST /admin/api/ai-fix
 * Manually triggers DeepSeek AI analysis for failed events from a scraper run.
 * Body: { run_id: string } — processes failed_events from that run's extraction_report.
 * Processes up to 20 events per call to stay within timeout limits.
 * A call that brings back no answer leaves the event alone and is reported as
 * unavailable, with its reason. A failed event write is reported as
 * write_failed, with its error, and counted apart. An event deleted since the
 * run (the write matched no row) is reported as gone and counted apart too, and
 * so is an event that the operator has confirmed: nothing is asked about it and
 * it is reported as skipped_confirmed (#124).
 * Without DEEPSEEK_API_KEY it does not run (503).
 */

import { NextResponse } from "next/server";
import type { ExtractionReport } from "@sg-today/types";
import { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { adminRoute } from "@/lib/admin/admin-route";
import type { AiFixRequest, AiFixResponse, AiFixRow } from "@/lib/admin/contracts";
import { readErrorMessage } from "@/lib/read-error";
import { askDateAnswer } from "@/lib/admin/admin-deepseek";
import { readConfirmedIds, updateUnlessConfirmed } from "@/lib/admin/unconfirmed-events";

export const runtime = "edge";

const CONFIDENCE_THRESHOLD = 80;
const BATCH_LIMIT = 20;

export const POST = adminRoute<AiFixResponse>(async (request) => {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPSEEK_API_KEY is not set, so the AI fix cannot run" },
      { status: 503 },
    );
  }
  const supabase = getAdminSupabase();
  const { run_id } = (await request.json()) as Partial<AiFixRequest>;

  if (!run_id) return NextResponse.json({ error: "run_id required" }, { status: 400 });

  // Load the run and its extraction report
  const {
    data: run,
    error: runErr,
    status,
  } = await supabase
    .from("scraper_runs")
    .select("id, source, extraction_report")
    .eq("id", run_id)
    .maybeSingle();

  // A failed read is not a missing run (#256).
  if (runErr) {
    return NextResponse.json(
      { error: `Couldn't read the run: ${readErrorMessage(runErr, status)}` },
      { status: 500 },
    );
  }
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });

  const report = run.extraction_report as ExtractionReport | null;

  const failedEvents = report?.failed_events ?? [];
  const toProcess = failedEvents
    .filter((e) => e.raw_date_text && e.issue !== "no_time_in_source")
    .slice(0, BATCH_LIMIT);

  if (toProcess.length === 0) {
    return NextResponse.json({ processed: 0, resolved: 0, message: "No actionable events" });
  }

  const confirmed = await readConfirmedIds(
    supabase,
    toProcess.map((ev) => ev.id),
  );
  if ("error" in confirmed) return NextResponse.json(confirmed, { status: 500 });

  let resolved = 0;
  let unavailable = 0;
  let writeFailed = 0;
  let gone = 0;
  let skippedConfirmed = 0;
  const results: AiFixRow[] = [];

  for (const ev of toProcess) {
    if (!ev.raw_date_text) {
      results.push({ id: ev.id, status: "skipped" });
      continue;
    }
    if (confirmed.has(ev.id)) {
      skippedConfirmed++;
      results.push({ id: ev.id, status: "skipped_confirmed" });
      continue;
    }

    const extracted = await askDateAnswer(apiKey, run.source, ev.raw_date_text);
    if ("unavailable" in extracted) {
      unavailable++;
      results.push({ id: ev.id, status: "unavailable", reason: extracted.unavailable });
      continue;
    }
    const resolves = extracted.confidence >= CONFIDENCE_THRESHOLD && !!extracted.start_date;
    let update: Record<string, unknown> = { review_status: "needs_review" };
    if (resolves) {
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
    const write = await updateUnlessConfirmed(supabase, ev.id, update);
    if (write.status === "write_failed") {
      writeFailed++;
      results.push({ id: ev.id, status: write.status, error: write.error });
    } else if (write.status !== "written") {
      if (write.status === "gone") gone++;
      else skippedConfirmed++;
      results.push({ id: ev.id, status: write.status });
    } else {
      if (resolves) resolved++;
      results.push({
        id: ev.id,
        status: resolves ? "resolved" : "failed",
        confidence: extracted.confidence,
      });
    }
  }

  return NextResponse.json({
    processed: toProcess.length,
    resolved,
    unavailable,
    write_failed: writeFailed,
    gone,
    skipped_confirmed: skippedConfirmed,
    results,
  });
});
