/**
 * POST /admin/api/ai-fix
 * Manually triggers DeepSeek AI analysis for failed events from a scraper run.
 * Body: { run_id: string } — processes failed_events from that run's extraction_report.
 * Processes up to 20 events per call to stay within timeout limits.
 * A call that brings back no answer leaves the event alone and is reported as
 * unavailable, with its reason. A failed event write is reported as
 * write_failed, with its error, and counted apart. An event deleted since the
 * run (the write matched no row) is reported as gone and counted apart too.
 * Without DEEPSEEK_API_KEY it does not run (503).
 */

import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";
import { readErrorMessage } from "@/lib/read-error";
import { askDateAnswer, type UnavailableReason } from "@/lib/admin-deepseek";

export const runtime = "edge";

const CONFIDENCE_THRESHOLD = 80;
const BATCH_LIMIT = 20;

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "DEEPSEEK_API_KEY is not set, so the AI fix cannot run" },
      { status: 503 },
    );
  }
  const supabase = getAdminSupabase();
  const body = (await request.json()) as { run_id: string };
  const { run_id } = body;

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

  const report = run.extraction_report as {
    failed_events: { id: string; raw_date_text: string | null; issue: string }[];
  } | null;

  const failedEvents = report?.failed_events ?? [];
  const toProcess = failedEvents
    .filter((e) => e.raw_date_text && e.issue !== "no_time_in_source")
    .slice(0, BATCH_LIMIT);

  if (toProcess.length === 0) {
    return NextResponse.json({ processed: 0, resolved: 0, message: "No actionable events" });
  }

  let resolved = 0;
  let unavailable = 0;
  let writeFailed = 0;
  let gone = 0;
  const results: (
    | { id: string; status: "resolved" | "failed"; confidence: number }
    | { id: string; status: "skipped" | "gone" }
    | { id: string; status: "unavailable"; reason: UnavailableReason }
    | { id: string; status: "write_failed"; error: string }
  )[] = [];

  for (const ev of toProcess) {
    if (!ev.raw_date_text) {
      results.push({ id: ev.id, status: "skipped" });
      continue;
    }

    const extracted = await askDateAnswer(apiKey, run.source, ev.raw_date_text);
    if ("unavailable" in extracted) {
      unavailable++;
      results.push({ id: ev.id, status: "unavailable", reason: extracted.unavailable });
      continue;
    }
    // A write that fails leaves the event as it was, so the row is reported
    // as write_failed with the error, never as resolved or sent to review (#287).
    // The ids come from the run's report, and the event may have been deleted
    // since: a write that matched no row is reported as gone (#362).
    if (extracted.confidence < CONFIDENCE_THRESHOLD || !extracted.start_date) {
      const write = await supabase
        .from("events")
        .update({ review_status: "needs_review" })
        .eq("id", ev.id)
        .select("id");
      if (write.error) {
        writeFailed++;
        results.push({
          id: ev.id,
          status: "write_failed",
          error: readErrorMessage(write.error, write.status),
        });
      } else if (!write.data?.length) {
        gone++;
        results.push({ id: ev.id, status: "gone" });
      } else {
        results.push({ id: ev.id, status: "failed", confidence: extracted.confidence });
      }
      continue;
    }

    const startTime = extracted.start_time
      ? `${extracted.start_date}T${extracted.start_time}:00+08:00`
      : `${extracted.start_date}T00:00:00+08:00`;
    const endTime =
      extracted.end_date && extracted.end_time
        ? `${extracted.end_date}T${extracted.end_time}:00+08:00`
        : extracted.end_date
          ? `${extracted.end_date}T00:00:00+08:00`
          : null;

    const write = await supabase
      .from("events")
      .update({
        start_time: startTime,
        ...(endTime ? { end_time: endTime } : {}),
        review_status: "auto_resolved",
        deepseek_response: { extracted, confidence: extracted.confidence },
      })
      .eq("id", ev.id)
      .select("id");
    if (write.error) {
      writeFailed++;
      results.push({
        id: ev.id,
        status: "write_failed",
        error: readErrorMessage(write.error, write.status),
      });
      continue;
    }
    if (!write.data?.length) {
      gone++;
      results.push({ id: ev.id, status: "gone" });
      continue;
    }

    resolved++;
    results.push({ id: ev.id, status: "resolved", confidence: extracted.confidence });
  }

  return NextResponse.json({
    processed: toProcess.length,
    resolved,
    unavailable,
    write_failed: writeFailed,
    gone,
    results,
  });
}
